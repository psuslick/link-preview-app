import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ByteRateBudget } from '../server/traffic-budget.js';
import { IncrementalPreviewRecovery } from '../client/src/incremental-preview-recovery.js';
import { shouldContinueHostProbes } from '../client/src/preview-batch-policy.js';
import { outboundRequestSpacingMs, perHostRequestSpacingMs } from '../server/preview-runtime-policy.js';
import { buildSafePreviewDiagnosticReport } from '../client/src/safe-preview-diagnostics.js';

const server = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
const helper = readFileSync(new URL('../server/edge-fallback.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');
const SECRET = 'PRIVATE-PATH-8uQLjY1';

test('bandwidth pacing shares a reservation schedule between concurrent callers, without per-site data', async () => {
  let now = 1000;
  const waits = [];
  const budget = new ByteRateBudget({ bytesPerSecond: 100, burstBytes: 100, clock: () => now, wait: async (ms) => { waits.push(ms); } });
  await Promise.all([budget.take(100), budget.take(100), budget.take(100)]);
  assert.deepEqual(waits, [1000, 2000]);
  assert.equal(budget.status().totalPacedBytes, 300);
  assert.equal(budget.status().bytesPerSecond, 100);
  assert.deepEqual(Object.keys(budget.status()).sort(), ['burstBytes', 'bytesPerSecond', 'totalPacedBytes', 'totalWaitMs']);
});

test('same-host and DNS-pressure pacing never get less conservative under pressure', () => {
  assert.equal(outboundRequestSpacingMs('normal'), 500);
  assert.ok(outboundRequestSpacingMs('elevated') > outboundRequestSpacingMs('normal'));
  assert.ok(outboundRequestSpacingMs('throttled') > outboundRequestSpacingMs('elevated'));
  assert.ok(perHostRequestSpacingMs('normal') >= 1500);
  assert.ok(perHostRequestSpacingMs('elevated') > perHostRequestSpacingMs('normal'));
  assert.ok(perHostRequestSpacingMs('throttled') > perHostRequestSpacingMs('elevated'));
});

test('incremental recovery starts before bulk producer finishes and never overlaps browser attempts', async () => {
  let active = 0, maxActive = 0;
  const started = [];
  let releaseFirst;
  const firstFinished = new Promise((resolve) => { releaseFirst = resolve; });
  const queue = new IncrementalPreviewRecovery({
    hostKey: (i) => i.host,
    shouldContinue: shouldContinueHostProbes,
    betweenAttemptsMs: 0,
    run: async (i) => {
      active++; maxActive = Math.max(maxActive, active); started.push(i.name);
      if (i.name === 'first') await firstFinished;
      active--;
      return { clientOk: true, image: 'poster' };
    },
    onDeferred: () => {}
  });
  const draining = queue.drain();
  queue.add({ name: 'first', host: 'example.test' });
  // A microtask tick proves that recovery runs while the producer is still open.
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, ['first']);
  queue.add({ name: 'second', host: 'example.test' });
  releaseFirst();
  queue.finishAdding();
  await draining;
  assert.deepEqual(started, ['first','second']);
  assert.equal(maxActive, 1);
});

test('unsuccessful same-host probes are limited to three, while a proven working host is not capped', async () => {
  const processed = [], deferred = [];
  const queue = new IncrementalPreviewRecovery({
    hostKey: (i) => i.host, shouldContinue: shouldContinueHostProbes, maxProbes: 3, betweenAttemptsMs: 0,
    run: async (i) => { processed.push(i.name); return { clientOk: true, image: i.host === 'works.test' ? 'image' : null }; },
    onDeferred: async (i) => { deferred.push(i.name); }
  });
  for (let i = 0; i < 10; i++) queue.add({ name: `blocked-${i}`, host: 'blocked.test' });
  for (let i = 0; i < 10; i++) queue.add({ name: `works-${i}`, host: 'works.test' });
  queue.finishAdding(); await queue.drain();
  assert.equal(processed.filter((x) => x.startsWith('blocked')).length, 3);
  assert.equal(processed.filter((x) => x.startsWith('works')).length, 10);
  assert.equal(deferred.length, 7);
});

test('stop after current browser request never launches queued work', async () => {
  let unblock;
  const gate = new Promise((resolve) => { unblock = resolve; });
  const started = [];
  const queue = new IncrementalPreviewRecovery({
    hostKey: (i) => i.host, shouldContinue: shouldContinueHostProbes, betweenAttemptsMs: 0,
    run: async (item) => { started.push(item.name); if (item.name === 'first') await gate; return { clientOk:true, image:'image' }; },
    onDeferred: async () => {}
  });
  const drain = queue.drain();
  queue.add({ host:'test.test', name:'first' });
  queue.add({ host:'test.test', name:'second' });
  await new Promise((resolve) => setImmediate(resolve));
  queue.stopAfterCurrent();
  unblock();
  await drain;
  assert.deepEqual(started, ['first']);
});

test('browser is bounded independently of ordinary HTTP and exports no content-bearing identity', () => {
  assert.match(server, /const GLOBAL_NETWORK_LIMIT = 4/);
  assert.match(server, /const PER_HOST_NETWORK_LIMIT = 1/);
  assert.match(server, /const IMAGE_NETWORK_LIMIT = 1/);
  assert.match(server, /const DNS_BASE_RATE_PER_SECOND = 3/);
  assert.match(server, /const BROWSER_PROXY_NETWORK_LIMIT = 2/);
  assert.match(server, /await responseByteBudget\.take\(used\.length\)/);
  assert.match(helper, /const MAX_BROWSER_ATTEMPT_BYTES = 8 \* 1024 \* 1024/);
  assert.match(helper, /upstream\.pipe\(limiter\)\.pipe\(clientSocket\)/);
  assert.match(helper, /clientSocket\.pipe\(uploadLimiter\)\.pipe\(upstream\)/);
  assert.match(helper, /const MAX_LOCAL_PROXY_SOCKETS = 16/);
  assert.match(helper, /const MAX_BROWSER_UPLOAD_BYTES = 1024 \* 1024/);
  assert.match(ui, /const CLIENT_CONCURRENCY = 2/);
  assert.match(ui, /const recoveryWorker = privacy\.browserFallback \? recovery\.drain\(\) : Promise\.resolve\(\)/);
  assert.match(ui, /Stop after current requests/);
  const report = buildSafePreviewDiagnosticReport({
    previews: [{ url:`https://sample.invalid/${SECRET}`, title: SECRET, error: SECRET, state:'ready' }],
    networkState: { traffic: { byteBudget: { bytesPerSecond: 524288 }, outboundStartGapMs:500, perHostStartGapMs:1750 } }
  });
  assert.match(report, /Backend transfer cap KiB\/s: 512/);
  assert.doesNotMatch(report, /PRIVATE-PATH|sample\.invalid/);
});
