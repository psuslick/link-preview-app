import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildSafePreviewDiagnosticReport } from '../client/src/safe-preview-diagnostics.js';

const helper = readFileSync(new URL('../server/edge-fallback.js', import.meta.url), 'utf8');
const backend = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
const frontend = readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');

const syntheticSecret = 'PRIVATE-EXAMPLE-NEVER-EXPORT-kT4Q';

test('portable Node can enable WebSocket in child processes explicitly', () => {
  // This tests the Node capability without contacting any website, browser, or service.
  const result = spawnSync(process.execPath, ['--experimental-websocket', '-p', 'typeof WebSocket'], {
    encoding: 'utf8', timeout: 4000
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'function');
});

test('both unattended Edge helpers receive the same WebSocket enablement as authorized helpers', () => {
  assert.match(backend, /"--experimental-websocket",\s*EDGE_HELPER_PATH/);
  assert.match(backend, /\["--experimental-websocket", EDGE_HELPER_PATH, targetUrl, "9000"/);
  assert.match(helper, /"--experimental-websocket",\s*path\.join\(path\.dirname\(fileURLToPath\(import\.meta\.url\)\), "edge-headless-cdp\.js"\)/);
  assert.match(helper, /preflightError/);
  assert.match(helper, /preflightStage/);
  assert.match(backend, /browserFallbackPreflightError: browserPreflightError/);
});

test('legacy failure retains only fixed, privacy-safe reason/stage categories', () => {
  const summary = buildSafePreviewDiagnosticReport({
    capturedAt: new Date('2026-11-15T11:00:00Z'),
    previews: [
      { url: `https://${syntheticSecret}.invalid/private`, title: syntheticSecret,
        browserFallbackAttempted: true, browserFallbackStage: 'legacy_dump',
        browserFallbackError: 'edge_fallback_timeout',
        browserFallbackPreflightStage: 'debugger_connect',
        browserFallbackPreflightError: 'debugger_not_ready', state: 'ready' },
      { url: `https://${syntheticSecret}.invalid/other`, title: syntheticSecret,
        browserFallbackAttempted: true, browserFallbackStage: 'legacy_dump',
        browserFallbackError: `server timed out on ${syntheticSecret}`,
        browserFallbackPreflightStage: `navigation:${syntheticSecret}`,
        browserFallbackPreflightError: `raw ${syntheticSecret}`, state: 'ready' }
    ]
  });
  assert.match(summary, /fallbackStage_legacy_dump: 2/);
  assert.match(summary, /fallbackPreflightFailure_debugger: 1/);
  assert.match(summary, /fallbackPreflightFailure_other: 1/);
  assert.match(summary, /fallbackPreflightStage_debugger_connect: 1/);
  assert.match(summary, /fallbackPreflightStage_unreported: 1/);
  assert.doesNotMatch(summary, /PRIVATE-EXAMPLE-NEVER-EXPORT|\.invalid|private\/|server timed out|raw /);
});

test('restored workspace clears abandoned browser queues without initiating browser requests', () => {
  assert.match(frontend, /const restored = \(state\.previews \|\| \[\]\)\.map\(\(item\) => \{/);
  assert.match(frontend, /browserFallbackQueued: false/);
  assert.match(frontend, /interrupted \? \{ state: "queued"/);
  assert.match(frontend, /interruptedByReload: true/);
  assert.match(frontend, /The automated browser pass is over; never leave stale queued indicators/);
});
