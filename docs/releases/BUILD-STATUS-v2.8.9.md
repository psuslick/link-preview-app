# Link Preview App v2.8.9 — efficiency and recovery

Based on the complete v2.8.8 repository. No build-system, bootstrap, launcher,
Node dependency or headless browser dependency changes.

## What the privacy-safe v2.8.8 report revealed

- 170 submitted links, 33 with thumbnail candidates, 137 without at capture.
- 49 interrupted by app-tab reload; v2.8.8 had incorrectly classified them as
  failed rather than paused/unstarted work.
- 76 HTTP timeout events across 186 logical backend requests. The report does
  not prove the proportion of unique URLs that timed out, since one logical
  request may attempt more than one connection.
- Completed HTTP body reads were fast (mean 67 ms); the 3 browser attempts
  spent ~11.4 seconds in poster wait and did not find an image.
- No DNS errors in this report. Network response body budget did not appear as
  a dominant wait in the observed timings.

## Source-level corrections

1. **Single-attempt initial HTML pass:** remove automatic retries on ordinary
   imported HTML previews. Explicit manual Retry remains available. Other
   specialized requests retain their existing retry policies.
2. **Avoid unnecessary root probes:** a timeout, reset, temporary network error
   or TLS failure no longer leads to redundant homepage probes that could not
   establish a host-dead classification. Hard DNS/connect errors still require
   independent root confirmations. HTTP 404/410 still requires the existing
   exact-URL confirmation.
3. **Resumable tab-reload work:** previously loading/queued items restore as
   queued, flagged as interrupted, with no unsolicited reprocessing. Resume
   unstarted links explicitly from the existing UI.
4. **Clearer bounded diagnostics:** add numeric `http_attempts`,
   `http_timeout_headers`, `http_timeout_body`, `http_retry_attempts`,
   `host_root_checks_avoided`, and `http_headers_failed` timings. Separate
   completed-missing from unprocessed-missing previews.

## Compatibility and safety

The v2.8.7 outbound limits, per-host pacing, DNS governor, private-IP checks,
read-only host mapping, consent boundaries, RAM-only workspace, zero raw-link
telemetry, and no HA/Kuma integration are preserved. The timeout-stage report
uses a fixed category allowlist; no URLs, domains, identifiers, titles,
response bodies, raw errors, cookies or page content are exported.

No automatic site-verification acceptance is introduced. Sources that don't
expose a public poster may remain unavailable.

## Validation

- Node regression tests including v2.8.9 timeout, root-probe, reload, and
  report-privacy tests
- server JS syntax and frontend JSX parse checks
- archive integrity, public-facing wording and Git-ready structure checks

Live Windows Sandbox/Edge behavior cannot be confirmed in this environment.
