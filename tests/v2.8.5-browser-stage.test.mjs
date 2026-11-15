import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { safeBrowserStage, buildSafePreviewDiagnosticReport } from '../client/src/safe-preview-diagnostics.js';

const SECRET = 'DO_NOT_INCLUDE_PRIVATE_VIDEO_URL_K79';
const fakeUrl = `https://${SECRET}.invalid/watch/secret`;

const samples = [
  ['debugger_connect','debugger_connect'],
  ['target_attach','target_attach'],
  ['navigation','navigation'],
  ['poster_wait','poster_wait'],
  ['scan_complete','scan_complete'],
  ['manual_required','manual_required'],
  [`poster_wait:${fakeUrl}`,'unreported'],
  [fakeUrl,'unreported'],
  [{ url: fakeUrl },'unreported'],
  [null,'unreported']
];

test('only fixed browser stage identifiers are accepted', () => {
  for (const [input, expected] of samples) assert.equal(safeBrowserStage(input), expected);
});

test('browser progress fields do not reveal any private data in aggregate report', () => {
  const report = buildSafePreviewDiagnosticReport({ previews: [
    { url: fakeUrl, title: SECRET, upstreamStatus: 403, browserFallbackAttempted: true, browserFallbackError: `Timeout for ${fakeUrl}`, browserFallbackStage: `navigation:${fakeUrl}`, state: 'ready' },
    { url: fakeUrl, title: SECRET, upstreamStatus: 200, browserFallbackAttempted: true, browserFallbackError: 'passive_browser_timeout', browserFallbackStage: 'poster_wait', state: 'ready' },
    { url: fakeUrl, title: SECRET, upstreamStatus: 200, browserFallbackAttempted: true, browserFallbackError: null, browserFallbackStage: 'poster_detected', state: 'ready' }
  ], capturedAt: new Date('2026-11-13T18:00:00.000Z') });
  assert.match(report, /fallbackStage_unreported: 1/);
  assert.match(report, /fallbackStage_poster_wait: 1/);
  assert.match(report, /fallbackStage_poster_detected: 1/);
  assert.doesNotMatch(report, /DO_NOT_INCLUDE_PRIVATE|\.invalid|https:|Timeout for/);
});

test('browser helper emits fixed stage events and keeps a hard deadline', () => {
  const cdp = readFileSync(new URL('../server/edge-headless-cdp.js', import.meta.url), 'utf8');
  const helper = readFileSync(new URL('../server/edge-fallback.js', import.meta.url), 'utf8');
  const backend = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
  assert.match(cdp, /LP_STAGE:/);
  assert.match(cdp, /stage\('navigation'\)/);
  assert.match(cdp, /stage\('poster_wait'\)/);
  assert.match(helper, /stage: lastStage/);
  assert.match(helper, /EDGE_TIMEOUT_MS/);
  assert.match(backend, /browserFallbackStage: browserStage/);
});
