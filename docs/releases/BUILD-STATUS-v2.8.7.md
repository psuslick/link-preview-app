# v2.8.7 — low-impact incremental browser recovery

## Changes

- Replaced the browser-after-entire-batch scheduling model with an in-memory,
  single-consumer fallback queue fed during initial processing.
- Reduced initial preview workers from 4 to 2; only one bounded browser worker
  runs alongside them. This never adds another browser worker.
- Kept at most three independent browser attempts per unresolved site until
  one returns a usable poster. Subsequent successful-source work remains
  sequential and paced. Unattempted items remain available for manual retry.
- Reduced the ordinary backend HTTP limit from 7 to 4, per-host limit from 2
  to 1, and image concurrency from 2 to 1.
- Increased normal request-start spacing to 500 ms and same-host spacing to
  1,750 ms. DNS pressure stretches both intervals.
- Reduced fresh DNS to 3/s base, 4/s maximum, and 1/s stressed minimum.
- Added a memory-only ordinary-backend 512 KiB/s sustained response budget
  (1 MiB burst), with streaming backpressure.
- Added isolated unattended-browser proxy limits: 2 network connections,
  256 KiB/s sustained downstream (512 KiB burst), 8 MiB per attempt, plus
  128 KiB/s sustained upstream and a 1 MiB upload ceiling. Resource caps and
  browser timeouts remain enforced. Visible manual sessions are not shaped.
- Added Stop after current requests and Resume unstarted links controls.
- Prevented unbounded scheduling of future HTTP start reservations while
  requests await network slots.
- Added only numeric pacing/bandwidth counters to the optional aggregate-only
  diagnostic report. No URL/domain/title/media information is exported.

## Caveats

The optional standalone local search service, user-opened Edge browser windows,
and external tool processes are not covered by the ordinary backend response
byte budget, although existing process limits and network guards remain in
place. Endpoint-side limits and ISP policies cannot be controlled by this app.
This is risk reduction, not a guarantee against all network disruption.

## Validation

- Run `node --test tests/*.test.mjs` against this source tree (no npm install).
- Run `node --check` for server and frontend JS; parse frontend JSX with tsc
  without installing dependencies.
- Browser/Windows Sandbox runtime needs a Windows-host integration test.

The complete Git-ready ZIP preserves `BOOTSTRAP/` and `LAUNCHER/`; no launcher or
bootstrap modification is needed. All runtime installs remain in Sandbox only.
