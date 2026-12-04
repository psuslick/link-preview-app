# v2.9.0 — selectable thumbnail extraction

## What's new

- Two explicit modes in the **Thumbnail extraction method** section:
  - **Fast / HTTP-first** (default): preserves the existing inexpensive metadata-first pipeline and bounded on-demand browser recovery.
  - **Browser-first** (opt-in): tries a single reusable Sandbox Edge worker for dynamic poster discovery before falling back to the same HTTP metadata extraction.
- Browser-first is lazy and sequential: one frontend preview worker, one persistent browser process, one active browser page. The browser is recycled after 40 pages or 90 seconds idle. Switching modes cannot start or restart a batch by itself.
- Both modes use the existing public-address validation, local safety proxy, DNS governor, fixed HTTP concurrency and request pacing, and capped response bandwidth. The persistent worker uses the same media-blocking policy as the one-shot browser inspector. No new automatic eligibility or identity confirmation is performed.
- The selected method is kept in the Sandbox's RAM-only workspace and attached to each completed preview. Mode-specific caches prevent an HTTP-first result from silently standing in for a fresh browser-first attempt.
- **Reprocess next 20 missing with selected method** is a user-triggered, bounded comparison action. It skips confirmed dead links and previews that have already been tried with that method. Existing completed thumbnails are not erased when switching.
- The safe aggregate diagnostic report counts completions and discovered thumbnail candidates by mode (a candidate is not proof the browser actually rendered the image); it includes no URLs, domains, titles, source IDs, cookies, raw errors or page contents.

## Scope and operational constraints

**This build toggles extraction methods, not queue ownership.** The existing frontend-owned import queue is retained in both modes. As in v2.8.9, a discarded app tab may interrupt unfinished work, which is retained as queued in Sandbox memory for explicit Resume. Moving batch execution completely to a backend-owned queue is a separate possible follow-up and is not claimed here.

The reusable browser uses a disposable profile in Windows Sandbox temporary storage; it is removed when idle or recycled and all remaining Sandbox data disappears when Sandbox closes. Diagnostics are RAM-only, with no persistent logs, and neither method has an HA/Kuma integration.

Browser-first may be slower on sites already providing complete public metadata. A genuine website verification step or an irretrievably unavailable source can still prevent unattended preview recovery. Source-level tests cannot prove live Windows Edge behavior.

## Validation

- 93 Node regression tests passed, including seven v2.9.0-specific tests for routing, queueing, private-network access blocking, report privacy, mode persistence and mode-separated cache behavior.
- All server JavaScript files pass syntax checks.
- React JSX and API parse checks passed.
- Full Git-ready archive integrity verified.
- Windows Sandbox + Edge integration not available in the build environment; live behavior still requires a local test.

## Installation

Merge the `link-preview-app/` contents over the current Git checkout, keep `.git`, commit and push, then launch Windows Sandbox using the existing `BOOTSTRAP/` and `LAUNCHER/` setup. No launcher, bootstrap or npm dependency changes are required.
