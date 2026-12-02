import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shouldProbeHostRoots, isHardHostUnreachableError } from '../server/host-reachability-policy.js';
import { AggregatePerformanceMetrics } from '../server/performance-metrics.js';
import { buildSafePreviewDiagnosticReport } from '../client/src/safe-preview-diagnostics.js';
const server = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');
const SECRET = 'PERSONAL-VIDEO-URL-PRIVATE-DO-NOT-EXPORT';

test('time-outs and transient network failures do not trigger root probes or host quarantine', () => {
  for (const error of ['request_timeout', 'socket hang up', 'ETIMEDOUT', 'ECONNRESET', 'TLS error', 'fetch failed', 'EAI_AGAIN']) {
    assert.equal(shouldProbeHostRoots({status:0, error}), false, error);
  }
  assert.equal(shouldProbeHostRoots({status:403, error:'ENOTFOUND'}), false);
  assert.equal(shouldProbeHostRoots({status:200}), false);
  for (const error of ['ENOTFOUND', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH']) {
    assert.equal(shouldProbeHostRoots({status:0,error}), true, error);
    assert.equal(isHardHostUnreachableError(error), true);
  }
  assert.match(server, /if \(!triggerHardFailure\) \{[\s\S]*?host_root_checks_avoided/);
});

test('fast initial HTML pass uses one network attempt; explicit retries remain possible', () => {
  const first = server.slice(server.indexOf('async function fetchHostAwareInitialHtml('), server.indexOf('function deadHostPreview('));
  assert.match(first, /const htmlResult = await fetchBounded\(targetUrl, \{ kind: "html", retries: 0 \}\)/);
  assert.equal((first.match(/fetchBounded\(targetUrl, \{ kind: "html", retries: 0 \}\)/g)||[]).length,3);
  assert.match(ui, /function retryFailed\(/);
  assert.match(ui, /function resumeUnstartedLinks\(/);
  assert.match(server, /const GLOBAL_NETWORK_LIMIT = 4/);
  assert.match(server, /const PER_HOST_NETWORK_LIMIT = 1/);
  assert.match(server, /const DNS_BASE_RATE_PER_SECOND = 3/);
});

test('reload-interrupted work is resumable, not counted as finished HTTP misses', () => {
  assert.match(ui, /interrupted \? \{ state: "queued", error: null, interruptedByReload: true \}/);
  assert.match(ui, /patchPreview\(item.id, \{ state: "loading", error: null, interruptedByReload: false \}\)/);
  const result = buildSafePreviewDiagnosticReport({previews:[
    {id:'1',url:`https://private.invalid/${SECRET}`,title:SECRET,error:null,state:'queued',interruptedByReload:true,upstreamStatus:null},
    {id:'2',url:`https://private.invalid/${SECRET}`,title:SECRET,error:SECRET,state:'ready',upstreamStatus:403},
    {id:'3',url:`https://private.invalid/${SECRET}`,title:SECRET,error:null,state:'ready',upstreamStatus:200,image:'https://private.invalid/poster.jpg'}
  ]});
  assert.match(result, /total: 3/);
  assert.match(result, /queued: 1/);
  assert.match(result, /failed: 0/);
  assert.match(result, /withoutThumb: 2/);
  assert.match(result, /missingCompleted: 1/);
  assert.match(result, /missingUnprocessed: 1/);
  assert.match(result, /missing_http401_403: 1/);
  assert.match(result, /missing_httpUnknown: 0/);
  assert.match(result, /interruptedByReload: 1/);
  assert.doesNotMatch(result, /private.invalid|PERSONAL-VIDEO|DO-NOT-EXPORT/);
});

test('timeout phase and retry metrics are fixed-category aggregates, not raw errors', () => {
  const metrics = new AggregatePerformanceMetrics();
  metrics.count('http_attempts'); metrics.count('http_timeout_headers'); metrics.count('http_retry_attempts'); metrics.count('host_root_checks_avoided');
  metrics.observe('http_headers_failed', 9235);
  metrics.count(`bad-${SECRET}`); metrics.observe(SECRET, 9999);
  const status = metrics.snapshot();
  assert.equal(status.counters.http_timeout_headers,1);
  assert.equal(status.counters.http_timeout_body,0);
  assert.equal(status.counters.http_retry_attempts,1);
  assert.equal(status.counters.host_root_checks_avoided,1);
  assert.equal(status.timings.http_headers_failed.count,1);
  assert.doesNotMatch(JSON.stringify(status), /PERSONAL-VIDEO-URL/);
});
