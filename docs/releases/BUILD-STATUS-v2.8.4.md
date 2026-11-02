# v2.8.4 — Finder evidence and passive browser inspection

Base: complete v2.8.3 Git-ready source package.

Fixes:
- Include unloaded player-image URLs as tentative poster candidates; actual
  image fetching remains governed by the bounded image proxy.
- Allow a CDP navigation that times out its acknowledgement to continue under
  a hard browser deadline, and poll for later player initialization.
- Require distinctive media identity before a shared path/filename can
  classify a result as a possible mirror. Verified titles remain useful.
- Keep unknown-source search leads in raw/low-relevance sections, not lost.
- Use completed manual visual comparisons to re-rank the Finder; a verified
  visual match can promote a renamed candidate from the low-relevance section.
- Broaden discovery with a shorter title-core query and less overconstrained
  longer-version queries; searches remain privacy-toggle controlled.

All processing remains in disposable Windows Sandbox; no external telemetry.
No changes to BOOTSTRAP or LAUNCHER. No new dependencies or startup downloads.
Actual site compatibility and full Windows Sandbox/Edge integration are unverified.
