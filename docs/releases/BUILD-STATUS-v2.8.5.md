# v2.8.5 — browser fallback stage diagnosis

Based on v2.8.4 complete Git-ready source.

- Isolate the last reached local Edge inspection stage: launch, debugger connection,
  target attach, navigation, poster wait, consent handling, and completion.
- Include only validated stage-category counts in the copyable aggregate report.
- Keep all link data, source hostnames, page text, browser errors, and site-derived
  strings out of the report; do not add disk logs or any external telemetry.
- Preserve existing browser and DNS/network concurrency limits.
- Preserve BOOTSTRAP/ and LAUNCHER/ unchanged.

Source-level tests do not substitute for a Windows Sandbox integration run.
