# Link Preview App v2.8.8 — measurable performance without diagnostic logs

## Purpose

The conservative v2.8.7 network ceilings reduced throughput without proving
which component consumed processing time. v2.8.8 **does not increase traffic
limits**. It identifies where time is spent before tuning those limits and
avoids unnecessary repeated workspace serialization during status polling.

## Changes

- Backend timing histograms: complete outbound request, bounded HTTP headers,
  downloaded response body, per-host cooldown, global/host/image queue waits,
  start pacing, and deliberate transfer-budget waits.
- Browser helper timings: launch, debugger connection, navigation, poster wait,
  legacy fallback; overall browser attempt and queue time.
- Per-method fixed aggregate counters: upstream HTTP attempts/timeouts/rate-limit
  responses, browser outcomes, thumbnail proxy successes/failures.
- UI numeric-only samples: initial preview queue delay, incremental browser
  queue delay, visible thumbnail load successes and failed image attempts.
- New performance strip and expanded **Copy preview diagnostic report**. The
  latter includes per-stage counts, p50/p95 timings and service-cap settings.
- Corrected browser-helper forwarding of fixed preflight stages and timing
  counters **when a helper fails**, not only on success.
- Corrected parsing of browser stage messages split across process pipe chunks
  so one stage cannot be counted repeatedly.
- The RAM-only workspace is no longer re-uploaded merely because a periodic
  network-status poll changes aggregate telemetry counters. It still saves
  promptly when the link list, Finder, selection or other workspace state changes.

## Privacy and limits

Timings are stored in a bounded histogram of fixed internal categories. UI
image timing stores at most 512 numeric samples per category. No diagnostic
file, browser storage entry, external endpoint, app-to-monitor integration,
request URL/domain, title, media ID, cookie, page text, screenshot, or raw
error appears in diagnostic exports. Existing application link data remains
Sandbox-local in the current RAM-only workspace.

The HTTP concurrency, DNS governor, per-source delay, 512 KiB/s backend
response budget, browser proxy budget, and manual Stop controls all remain
unchanged. Browser, source and Finder requests still depend on remote services;
there is no guarantee of full preview coverage or no router/ISP effect.

## Testing

- Node.js regression suite including fixed-category privacy leakage tests.
- Syntax validation for server JavaScript and client JSX.
- Source-level tests confirm traffic ceiling constants remain unchanged.
- No Windows Sandbox/Edge integration test or real ISP/router load test was run
  as part of this package.

**Next diagnostic:** Process about 20–30 representative links and share the
new aggregate report when processing is idle. It should reveal whether time
is lost to queuing/pacing, remote responses, browser startup, or image loading.
