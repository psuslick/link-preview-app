// One bounded, reusable Sandbox Edge process for the optional browser-first mode.
// Shares the exact same public-network proxy, DNS governor, and transfer budget
// as the existing one-shot inspector. Everything is confined to Sandbox RAM or
// a disposable Sandbox temp profile; no diagnostic log or host mapping is used.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { appendLivePosterHints } from './browser-poster-hints.js';
import { EVALUATE_PAGE } from './edge-dom-policy.js';
import { shouldStopPassiveScan } from './preview-browser-policy.js';
import { startSafetyProxy, findEdgeExecutable, killTree, validateUrl } from './edge-fallback.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_DOM_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_MS = 15_000;
const IDLE_MS = 90_000;
const MAX_PAGES_PER_BROWSER = 40;
const STAGES = new Set(['browser_launch', 'debugger_connect', 'target_attach', 'navigation', 'poster_wait', 'consent_interaction', 'manual_required', 'poster_detected', 'scan_complete']);

function makeCdpSocket(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  let closed = false;
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('debugger_connection_failed')), { once: true });
  });
  ws.addEventListener('message', (event) => {
    let data;
    try { data = JSON.parse(String(event.data)); } catch { return; }
    // Deny media payload requests while leaving page scripts and metadata usable.
    if (data?.method === 'Fetch.requestPaused' && data?.sessionId && data.params?.requestId) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ id: ++id, method: 'Fetch.failRequest', sessionId: data.sessionId, params: { requestId: data.params.requestId, errorReason: 'BlockedByClient' } }));
      return;
    }
    if (!data?.id || !pending.has(data.id)) return;
    const task = pending.get(data.id);
    pending.delete(data.id);
    clearTimeout(task.timer);
    data.error ? task.reject(new Error('debugger_command_failed')) : task.resolve(data.result || {});
  });
  ws.addEventListener('close', () => {
    closed = true;
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error('debugger_closed')); }
    pending.clear();
  });
  return {
    async send(method, params = {}, sessionId = undefined, timeoutMs = 2500) {
      if (closed) throw new Error('debugger_closed');
      await ready;
      return await new Promise((resolve, reject) => {
        const requestId = ++id;
        const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('debugger_command_timeout')); }, timeoutMs);
        pending.set(requestId, { resolve, reject, timer });
        try { ws.send(JSON.stringify({ id: requestId, method, params, ...(sessionId ? { sessionId } : {}) })); }
        catch { clearTimeout(timer); pending.delete(requestId); reject(new Error('debugger_closed')); }
      });
    },
    close() { closed = true; try { ws.close(); } catch {} }
  };
}

export class PersistentEdgeSession {
  constructor() {
    this.proxy = null;
    this.browser = null;
    this.cdp = null;
    this.profile = null;
    this.pages = 0;
    this.pending = Promise.resolve();
    this.idleTimer = null;
    this.starting = null;
    this.closed = false;
  }
  async ensureStarted() {
    if (this.cdp && this.browser && this.browser.exitCode === null) return;
    if (this.starting) return await this.starting;
    this.starting = this.start();
    try { await this.starting; } finally { this.starting = null; }
  }
  async start() {
    if (typeof WebSocket !== 'function') throw new Error('websocket_api_unavailable');
    const edgeExe = await findEdgeExecutable();
    if (!edgeExe) throw new Error('edge_fallback_unavailable');
    await this.stop();
    this.profile = await fs.mkdtemp(path.join(os.tmpdir(), 'link-preview-persistent-edge-'));
    try {
      this.proxy = await startSafetyProxy();
      this.browser = spawn(edgeExe, [
        '--headless=new', '--disable-gpu', '--disable-quic', '--disable-extensions',
        '--disable-background-networking', '--disable-component-update', '--disable-default-apps',
        '--disable-sync', '--no-first-run', '--no-default-browser-check', '--mute-audio',
        '--autoplay-policy=user-gesture-required', '--blink-settings=imagesEnabled=false',
        '--disable-features=Prerender2,MediaRouter',
        `--proxy-server=http://127.0.0.1:${this.proxy.port}`, '--proxy-bypass-list=<-loopback>',
        `--user-data-dir=${this.profile}`, '--remote-debugging-port=0', 'about:blank'
      ], { windowsHide: true, stdio: 'ignore' });
      this.browser.once('error', () => {});
      const portFile = path.join(this.profile, 'DevToolsActivePort');
      let port = 0;
      for (let i = 0; i < 36; i += 1) {
        if (this.browser.exitCode !== null) break;
        await sleep(100);
        const text = await fs.readFile(portFile, 'utf8').catch(() => '');
        const n = Number(text.split(/\r?\n/)[0]);
        if (Number.isInteger(n) && n > 1023 && n <= 65535) { port = n; break; }
      }
      if (!port) throw new Error('debugger_not_ready');
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
      if (!response.ok) throw new Error('debugger_not_ready');
      const info = await response.json();
      if (!info?.webSocketDebuggerUrl) throw new Error('debugger_socket_missing');
      this.cdp = makeCdpSocket(info.webSocketDebuggerUrl);
      await this.cdp.send('Browser.getVersion', {}, undefined, 2000);
      this.pages = 0;
    } catch (error) {
      await this.stop();
      throw error;
    }
  }
  async inspect(rawUrl) {
    // The previous promise must settle before another request can use the
    // shared browser or reset the per-inspection proxy transfer ceiling.
    const next = this.pending.catch(() => {}).then(() => this.inspectSerial(rawUrl));
    this.pending = next.catch(() => {});
    return await next;
  }
  async inspectSerial(rawUrl) {
    const url = validateUrl(rawUrl).toString();
    clearTimeout(this.idleTimer);
    const started = Date.now();
    let targetId = null;
    let stage = 'browser_launch';
    try {
      await this.ensureStarted();
      // The existing safe proxy enforces the same sustained bandwidth budget;
      // reset only the per-page cumulative byte ceiling between serial pages.
      this.proxy.traffic.downloadedBytes = 0;
      stage = 'target_attach';
      const created = await this.cdp.send('Target.createTarget', { url: 'about:blank', background: true });
      targetId = created.targetId;
      const attached = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
      if (!attached.sessionId) throw new Error('target_attach_failed');
      const session = attached.sessionId;
      await this.cdp.send('Page.enable', {}, session);
      await this.cdp.send('Runtime.enable', {}, session);
      await this.cdp.send('Network.enable', {}, session).catch(() => {});
      await this.cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Media', requestStage: 'Request' }] }, session).catch(() => {});
      await this.cdp.send('Network.setBlockedURLs', { urls: ['*.mp4*', '*.m4v*', '*.webm*', '*.m3u8*', '*.mpd*', '*.m4a*', '*.mp3*', '*.mov*'] }, session).catch(() => {});
      stage = 'navigation';
      await this.cdp.send('Page.navigate', { url }, session, 3500).catch((e) => { if (!/timeout/.test(e.message || '')) throw e; });
      stage = 'poster_wait';
      let html = '';
      let manual = false;
      for (let i = 0; i < 12 && Date.now() - started < MAX_PAGE_MS - 1000; i += 1) {
        await sleep(i === 0 ? 400 : 450);
        const evaluated = await this.cdp.send('Runtime.evaluate', { expression: EVALUATE_PAGE, returnByValue: true }, session, 2200).catch(() => null);
        const value = evaluated?.result?.value || {};
        if (value.action === 'clicked_cookie_control') { stage = 'consent_interaction'; await sleep(500); stage = 'poster_wait'; continue; }
        html = appendLivePosterHints(value.html, value.posterHints);
        if (Buffer.byteLength(html) > MAX_DOM_BYTES) throw new Error('browser_dom_too_large');
        if (value.action === 'manual_required') { manual = true; stage = 'manual_required'; break; }
        if (shouldStopPassiveScan({ html, iteration: i, action: value.action })) { stage = 'poster_detected'; break; }
      }
      if (!html) throw new Error('empty_browser_dom');
      if (stage === 'poster_wait') stage = 'scan_complete';
      this.pages += 1;
      return { ok: true, html, stage, manualRequired: manual, networkBytes: this.proxy.traffic.downloadedBytes };
    } catch (error) {
      // Do not copy raw URL-bearing errors into diagnostic fields.
      const safe = new Set(['websocket_api_unavailable', 'edge_fallback_unavailable', 'debugger_not_ready', 'debugger_socket_missing', 'debugger_connection_failed', 'debugger_closed', 'debugger_command_failed', 'debugger_command_timeout', 'target_attach_failed', 'browser_dom_too_large', 'empty_browser_dom', 'private_network_url_blocked', 'private_network_dns_blocked']);
      const code = safe.has(error?.message) ? error.message : 'persistent_browser_failed';
      return { ok: false, error: code, stage: STAGES.has(stage) ? stage : 'browser_launch' };
    } finally {
      if (targetId && this.cdp) await this.cdp.send('Target.closeTarget', { targetId }, undefined, 1200).catch(() => {});
      if (this.pages >= MAX_PAGES_PER_BROWSER || !this.cdp || this.browser?.exitCode !== null) await this.stop();
      else {
        this.idleTimer = setTimeout(() => {
          // Queue cleanup behind any in-flight inspection, so a timer cannot
          // close the browser during a newly scheduled request.
          this.pending = this.pending.catch(() => {}).then(() => this.stop());
        }, IDLE_MS);
        this.idleTimer.unref?.();
      }
    }
  }
  async stop() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.cdp?.close();
    this.cdp = null;
    await killTree(this.browser).catch(() => {});
    this.browser = null;
    if (this.proxy) await this.proxy.close().catch(() => {});
    this.proxy = null;
    if (this.profile) await fs.rm(this.profile, { recursive: true, force: true }).catch(() => {});
    this.profile = null;
    this.pages = 0;
  }
}

// Lazy: no background browser process starts until the browser-first mode is used.
export const persistentEdgeSession = new PersistentEdgeSession();
