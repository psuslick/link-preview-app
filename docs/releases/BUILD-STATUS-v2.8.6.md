# v2.8.6 — unattended browser runtime compatibility and failure tracing

Diagnosed from anonymized v2.8.5 data: all 3 attempted browser fallbacks ended in
`legacy_dump` after timeout. The first-stage CDP failure was discarded by that
secondary fallback, preventing further diagnosis.

- Explicitly enable Node's built-in WebSocket capability in both Sandbox-local
  unattended browser child processes, matching the existing approved-session helper.
  This repairs an actual runtime incompatibility when the portable Node installation
  does not expose WebSocket by default.
- Retain the first inspector's fixed-category stage/error when the legacy fallback
  runs, adding *aggregate-only* preflight category counters to the diagnostic report.
- Clear stale browser-queued flags after processing and after restoring a reload
  snapshot; no retries are launched on reload.
- Preserve private-link protections, network limits, manual verification requirements,
  Sandbox RAM-only storage, and existing BOOTSTRAP/LAUNCHER files.

The ZIP is a complete source tree without Git history, with `link-preview-app/`
containing the app root. Test with 10-20 private URLs locally and copy only the
aggregate diagnostic report. No URLs or domains are required for debugging.

Source-level tests do not prove that Edge starts correctly inside Windows Sandbox.
