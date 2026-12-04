import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AggregatePerformanceMetrics } from '../server/performance-metrics.js';
import { createSafeTimingSeries } from '../client/src/safe-timing-series.js';
import { buildSafePreviewDiagnosticReport } from '../client/src/safe-preview-diagnostics.js';
import { ByteRateBudget } from '../server/traffic-budget.js';

const server = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
const edge = readFileSync(new URL('../server/edge-fallback.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');
const privateUrl = 'https://secret-host.invalid/video/private-12345?token=VERY_PRIVATE';
const privateText = 'PRIVATE-VIDEO-TITLE-X8P';

test('closed-allowlist histogram stores only aggregate bucket counts and caps its memory', () => {
  const perf = new AggregatePerformanceMetrics();
  for (let i = 0; i < 15000; i++) perf.observe('http_total', i % 101);
  perf.observe(privateUrl, 1234);
  perf.observe('http_total', NaN);
  perf.count(privateText);
  perf.count('http_requests');
  const snapshot = perf.snapshot();
  assert.equal(snapshot.timings.http_total.count, 15000);
  assert.equal(snapshot.timings.http_total.p95UpperMs, 100);
  assert.equal(snapshot.counters.http_requests, 1);
  assert.equal(snapshot.timings[privateUrl], undefined);
  assert.doesNotMatch(JSON.stringify(snapshot), /secret-host|PRIVATE-VIDEO/);
  assert.equal(perf.samples.get('http_total').bins.length, 23);
});

test('small numeric image samples are bounded while lifetime counts remain accurate', () => {
  const series = createSafeTimingSeries(10);
  for (let i = 0; i < 100; i++) series.observe('image_loaded', i);
  series.observe(privateText, 100);
  series.observe('image_failed', Number.POSITIVE_INFINITY);
  const result = series.snapshot();
  assert.equal(result.image_loaded.count, 100);
  assert.equal(result.image_loaded.sampled, 10);
  assert.equal(result.image_loaded.p50Ms, 94);
  assert.equal(result.image_failed.count, 0);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE-VIDEO/);
});

test('time breakdown does not echo private per-link data or arbitrary labels from its input', () => {
  const report = buildSafePreviewDiagnosticReport({
    previews: [{ url: privateUrl, title: privateText, error: privateText,
      clientMs: 320, state: 'ready', upstreamStatus: 403 }],
    networkState: { performance: {
      timings: {
        http_total: { count: 9, p50UpperMs: 200, p95UpperMs: 6000, meanMs: 400, maxMs: 9200 },
        [privateUrl]: { count: 1, p50UpperMs: privateText }
      },
      counters: { browser_failed: 3, [privateText]: 999 }
    }, traffic: {} },
    clientTiming: {
      image_loaded: { count: 3, sampled: 3, p50Ms: 200, p95Ms: 350 },
      [privateUrl]: { count: 5, p50Ms: 100 }
    },
    workspaceLoaded: true
  });
  assert.match(report, /v2\.9\.0/);
  assert.match(report, /Preview client p95: 320 ms/);
  assert.match(report, /timing_http_total: n=9 p50<=200ms p95<=6000ms/);
  assert.match(report, /clientTiming_image_loaded: n=3 sampled=3 p50=200ms p95=350ms/);
  assert.match(report, /perf_browser_failed: 3/);
  assert.doesNotMatch(report, /PRIVATE-VIDEO|secret-host|private-12345|VERY_PRIVATE/);
});

test('performance instrumentation does not loosen outbound traffic protections', () => {
  assert.match(server, /const GLOBAL_NETWORK_LIMIT = 4/);
  assert.match(server, /const PER_HOST_NETWORK_LIMIT = 1/);
  assert.match(server, /bytesPerSecond: 512 \* 1024/);
  assert.match(server, /const DNS_BASE_RATE_PER_SECOND = 3/);
  assert.match(server, /performance: performanceMetrics\.snapshot\(\)/);
  assert.match(server, /performanceMetrics\.observe\('http_start_pace'/);
  assert.match(server, /performanceMetrics\.observe\('http_body_budget'/);
  assert.match(edge, /stageBuffer = \(lines\.pop\(\) \|\| ''\)\.slice\(-128\)/);
  assert.match(ui, /clientTimingRef\.current\.snapshot\(\)/);
  assert.match(ui, /Stop after current requests/);
});

test('byte budget still imposes scheduled waits and reports them without content', async () => {
  let now = 1000;
  const waited = [];
  const rate = new ByteRateBudget({ bytesPerSecond: 100, burstBytes: 100,
    clock: () => now, wait: async (delay) => waited.push(delay) });
  assert.equal(await rate.take(100), 0);
  assert.equal(await rate.take(100), 1000);
  assert.deepEqual(waited, [1000]);
  assert.equal(rate.status().totalPacedBytes, 200);
});


test('stage timing survives failed Edge helpers and periodic diagnostic polls avoid workspace snapshot churn', () => {
  assert.match(server, /preflightError: parsed\.preflightError \|\| null/);
  assert.match(server, /stageTimings: parsed\.stageTimings \|\| null/);
  assert.match(server, /networkBytes: Number\(parsed\.networkBytes\) \|\| 0/);
  assert.match(ui, /\[workspaceLoaded, previews, finderJobs, selected, excludedDomains, inputText, collectedTabText, activeTab, hideMissingThumbnails, previewMode\]/);
  assert.match(ui, /sessionTelemetry, hideMissingThumbnails, previewMode/);
});
