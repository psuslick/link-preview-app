import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PersistentEdgeSession } from '../server/persistent-edge-session.js';
import { validateUrl } from '../server/edge-fallback.js';
import { buildSafePreviewDiagnosticReport } from '../client/src/safe-preview-diagnostics.js';
const ui = fs.readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
const api = fs.readFileSync(new URL('../client/src/api.js', import.meta.url), 'utf8');
const broker = fs.readFileSync(new URL('../server/persistent-edge-session.js', import.meta.url), 'utf8');

test('both extraction methods are selectable; original HTTP-first path remains default', () => {
  assert.match(ui, /useState\("http-first"\)/);
  assert.match(ui, /Fast \/ HTTP-first/);
  assert.match(ui, /Browser-first/);
  assert.match(ui, /disabled=\{processing \|\| !privacy\.browserFallback\}/);
  assert.match(ui, /previewMode: "http-first"/);
  assert.match(api, /JSON\.stringify\(\{ url, allowBrowserFallback, privacy: privacy \|\| null, forceReachability: Boolean\(forceReachability\), previewMode \}\)/);
  assert.match(server, /previewMode === "browser-first" && allowBrowserFallback/);
});

test('switching modes uses separate caches; browser-first does not repeat browser after a miss', () => {
  assert.match(server, /previewMode === "browser-first" \? "browser-first:" : ""/);
  assert.match(server, /shouldTryBrowser = allowBrowserFallback && needsBrowserFallback && !earlyBrowser/);
  assert.match(server, /if \(earlyBrowserMetadata\?\.image\)/);
  assert.match(server, /if \(earlyBrowserMetadata\) metadata = mergeMetadata/);
});

test('persistent Edge worker serializes pages without silently spawning work', async () => {
  const worker = new PersistentEdgeSession();
  let concurrent = 0; let maxConcurrent = 0;
  const started = [];
  worker.inspectSerial = async (u) => {
    concurrent += 1; maxConcurrent = Math.max(maxConcurrent, concurrent);
    started.push(u);
    await new Promise((resolve) => setTimeout(resolve, 6));
    concurrent -= 1;
    return { ok: true };
  };
  const results = await Promise.all([
    worker.inspect('https://example.org/v1'),
    worker.inspect('https://example.org/v2'),
    worker.inspect('https://example.org/v3')
  ]);
  assert.equal(results.length, 3);
  assert.deepEqual(started, ['https://example.org/v1', 'https://example.org/v2', 'https://example.org/v3']);
  assert.equal(maxConcurrent, 1);
});

test('persistent mode rejects local/private URLs before network access', () => {
  assert.throws(() => validateUrl('http://127.0.0.1/'), /private_network_url_blocked/);
  assert.throws(() => validateUrl('http://192.168.1.1/'), /private_network_url_blocked/);
  assert.throws(() => validateUrl('http://[::1]/'), /private_network_url_blocked/);
  assert.throws(() => validateUrl('file:///C:/Windows/win.ini'), /unsupported_protocol/);
});

test('persistent inspector retains network budget, local-only proxy and passive consent policy', () => {
  assert.match(broker, /startSafetyProxy\(\)/);
  assert.match(broker, /validateUrl\(rawUrl\)/);
  assert.match(broker, /MAX_PAGES_PER_BROWSER/);
  assert.match(broker, /IDLE_MS/);
  assert.match(broker, /--proxy-server=http:\/\/127\.0\.0\.1:/);
  assert.match(broker, /resourceType: 'Media'/);
  assert.match(broker, /EVALUATE_PAGE/);
  assert.doesNotMatch(broker, /writeFile|appendFile|createWriteStream|localStorage|sessionStorage/);
});

test('diagnostic mode names and counts are fixed, never echo untrusted user strings', () => {
  const secret = 'SECRET-SITE-UNIQUE-MARKER';
  const report = buildSafePreviewDiagnosticReport({
    previewMode: secret,
    previews: [
      { state: 'ready', image: 'https://private.invalid/a.jpg', title: secret, previewMode: secret },
      { state: 'ready', previewMode: 'browser-first', url: `https://${secret}.invalid/video` },
      { state: 'ready', image: 'https://private.invalid/b.jpg', previewMode: 'browser-first' }
    ],
    capturedAt: new Date('2026-12-04T00:00:00.000Z')
  });
  assert.match(report, /Selected thumbnail method: http-first/);
  assert.match(report, /Mode HTTP-first completed: 1/);
  assert.match(report, /Mode browser-first completed: 2/);
  assert.match(report, /Mode browser-first with candidate: 1/);
  assert.doesNotMatch(report, /SECRET-SITE|private\.invalid|video|a\.jpg|b\.jpg/);
});

test('mode state remains RAM-only and changing it never queues a full reimport', () => {
  assert.match(ui, /hideMissingThumbnails, previewMode/);
  assert.match(ui, /\["http-first", "browser-first"\]\.includes\(state\.previewMode\)/);
  assert.doesNotMatch(ui, /localStorage\.setItem\([^\n]*(?:previewMode|previewMethod)/);
});
