// Privacy-safe, aggregate-only diagnostic report. Never serialize preview
// objects, URLs, hostnames, titles, metadata, content, IDs or raw errors.
const METHODS = ["metadata-no-thumbnail", "edge-no-thumbnail", "edge-fallback-queued", "blocked-no-thumbnail", "retrying"];
const KEYS = ["queued", "loading", "ready", "failed"];
const FALLBACK_CATEGORIES = ["unavailable", "launch", "timeout", "debugger", "empty_dom", "challenge", "resource_limit", "network", "other", "none"];
const BROWSER_STAGES = ['browser_launch', 'worker_start', 'debugger_connect', 'target_attach', 'navigation', 'poster_wait', 'consent_interaction', 'manual_required', 'poster_detected', 'scan_complete', 'legacy_dump'];
export function safeBrowserStage(value) {
  return typeof value === 'string' && BROWSER_STAGES.includes(value) ? value : 'unreported';
}

// Match only known INTERNAL error codes. Unknown strings are collapsed to a
// fixed "other" category, never copied verbatim or partially into a report.
export function classifySafeBrowserFailure(value) {
  if (typeof value !== "string" || !value.trim()) return "none";
  if (/^(?:edge_fallback_unavailable|edge_unavailable)$/.test(value)) return "unavailable";
  if (/^(?:edge_launch_failed|edge_helper_launch_failed|passive_browser_worker_error|authorized_session_probe_launch_failed|edge_helper_exit_(?:unknown|\d+))$/.test(value)) return "launch";
  if (/^(?:edge_helper_timeout|edge_fallback_timeout|passive_browser_timeout|authorized_session_probe_timeout|debugger_command_timeout)$/.test(value)) return "timeout";
  if (/^(?:debugger_not_ready|debugger_socket_missing|debugger_connection_failed|debugger_closed|websocket_api_unavailable|target_attach_failed|devtools_browser_socket_missing|debugger_command_failed|passive_browser_bad_output|headless_dom_failed)$/.test(value)) return "debugger";
  if (/^(?:empty_browser_dom|edge_empty_dom|edge_empty_dom_(?:unknown|\d+))$/.test(value)) return "empty_dom";
  if (/^(?:edge_challenge_page|edge_challenge_circuit_open|authorized_session_challenge_page)$/.test(value)) return "challenge";
  if (/^(?:edge_dom_too_large|browser_dom_too_large|edge_helper_output_too_large|passive_browser_output_too_large|authorized_session_output_too_large)$/.test(value)) return "resource_limit";
  if (/^(?:private_network_url_blocked|private_network_dns_blocked|proxy_http_only)$/.test(value)) return "network";
  return "other";
}

function httpStatusCategory(status) {
  // Upstream status only. Never include response text or a page URL.
  if (status === 200) return "http200";
  if ([401, 403].includes(status)) return "http401_403";
  if ([404, 410].includes(status)) return "http404_410";
  if ([429, 503].includes(status)) return "http429_503";
  if (Number.isInteger(status) && status >= 100 && status <= 599) return "httpOther";
  return "httpUnknown";
}

// Every key is a fixed internal category; never enumerate server-provided
// arbitrary keys in a user-copyable report.
const SAFE_SERVER_TIMINGS = [
  'http_total', 'http_cooldown', 'http_image_queue', 'http_global_queue',
  'http_host_queue', 'http_start_pace', 'http_headers', 'http_headers_failed', 'http_body',
  'http_body_budget', 'browser_queue', 'browser_attempt', 'browser_launch',
  'browser_debugger', 'browser_navigation', 'browser_poster_wait',
  'browser_legacy', 'preview_total'
];
const SAFE_SERVER_COUNTERS = [
  'http_requests', 'http_attempts', 'http_timeouts', 'http_timeout_headers', 'http_timeout_body', 'http_retry_attempts', 'host_root_checks_avoided', 'http_429_503', 'browser_started',
  'browser_success', 'browser_no_poster', 'browser_failed',
  'image_proxy_success', 'image_proxy_failure'
];
const SAFE_CLIENT_TIMINGS = ['image_loaded', 'image_failed', 'browser_queue_wait', 'initial_queue_wait'];
function safeInt(value) { return Number.isFinite(value) ? Math.max(0, Math.min(600000000, Math.round(value))) : 0; }
function safeQuantile(value) { return value === '>300000' ? '>300000' : String(safeInt(value)); }
function numericPercentiles(values) {
  const n = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a,b)=>a-b);
  return { count: n.length, p50Ms: n.length ? Math.round(n[Math.ceil(n.length*0.5)-1]) : 0,
    p95Ms: n.length ? Math.round(n[Math.ceil(n.length*0.95)-1]) : 0 };
}
export function buildSafePreviewDiagnosticReport({ previews = [], networkState = {}, workspaceLoaded = false, processing = false, previewMode = "http-first", capturedAt = new Date(), clientTiming = {} } = {}) {
  const methods = Object.fromEntries(METHODS.map((name) => [name, 0]));
  const failures = Object.fromEntries(FALLBACK_CATEGORIES.map((name) => [`fallbackFailure_${name}`, 0]));
  const stages = Object.fromEntries([...BROWSER_STAGES, 'unreported'].map((name) => [`fallbackStage_${name}`, 0]));
  const preflightFailures = Object.fromEntries(FALLBACK_CATEGORIES.map((name) => [`fallbackPreflightFailure_${name}`, 0]));
  const preflightStages = Object.fromEntries([...BROWSER_STAGES, 'unreported'].map((name) => [`fallbackPreflightStage_${name}`, 0]));
  const statuses = Object.fromEntries(["http200", "http401_403", "http404_410", "http429_503", "httpOther", "httpUnknown"].map((name) => [`missing_${name}`, 0]));
  const counts = { total: previews.length, thumb: 0, withoutThumb: 0, missingCompleted: 0, missingUnprocessed: 0, queued: 0, loading: 0, ready: 0, failed: 0,
    fallbackQueued: 0, fallbackAttempted: 0, fallbackUsed: 0, fallbackAttemptedWithoutImage: 0,
    fallbackNotAttemptedWithoutImage: 0, skippedByHostPolicy: 0,
    verificationDetected: 0, sessionRecommended: 0, approvedSession: 0,
    http200NoThumb: 0, htmlBodyRead: 0, extraHtmlFetch: 0, interruptedByReload: 0 };
  let totalClientMs = 0, timed = 0;
  const clientElapsed = [];
  for (const item of previews) {
    if (KEYS.includes(item.state)) counts[item.state]++;
    const hasImage = Boolean(item.image || item.images?.length);
    if (hasImage) counts.thumb++;
    else {
      counts.withoutThumb++;
      if (item.state === 'queued' || item.state === 'loading') counts.missingUnprocessed++;
      else {
        counts.missingCompleted++;
        statuses[`missing_${httpStatusCategory(item.upstreamStatus)}`]++;
      }
    }
    if (METHODS.includes(item.method)) methods[item.method]++;
    if (item.browserFallbackQueued) counts.fallbackQueued++;
    if (item.browserFallbackAttempted) {
      counts.fallbackAttempted++;
      if (!hasImage) counts.fallbackAttemptedWithoutImage++;
      failures[`fallbackFailure_${classifySafeBrowserFailure(item.browserFallbackError)}`]++;
      stages[`fallbackStage_${safeBrowserStage(item.browserFallbackStage)}`]++;
      if (item.browserFallbackPreflightError) {
        preflightFailures[`fallbackPreflightFailure_${classifySafeBrowserFailure(item.browserFallbackPreflightError)}`]++;
        preflightStages[`fallbackPreflightStage_${safeBrowserStage(item.browserFallbackPreflightStage)}`]++;
      }
    } else if (!hasImage) counts.fallbackNotAttemptedWithoutImage++;
    if (item.browserFallback) counts.fallbackUsed++;
    if (item.browserFallbackSkippedReason === "same_host_public_probe_unresolved") counts.skippedByHostPolicy++;
    if (item.manualVerificationRequired) counts.verificationDetected++;
    if (item.siteSessionRecommended) counts.sessionRecommended++;
    if (item.authorizedBrowserProfile || item.authorizedBrowserSession) counts.approvedSession++;
    if (item.upstreamStatus === 200 && !hasImage) counts.http200NoThumb++;
    if (item.passiveBodyRead) counts.htmlBodyRead++;
    if (item.passiveBodyRetry) counts.extraHtmlFetch++;
    if (item.interruptedByReload || item.error === "Interrupted by app-tab reload; use Retry failed to resume.") counts.interruptedByReload++;
    if (Number.isFinite(item.clientMs)) { totalClientMs += item.clientMs; timed++; clientElapsed.push(item.clientMs); }
  }
  const dns = networkState?.dns || {}, http = networkState?.http || {}, traffic = networkState?.traffic || {};
  const performanceData = networkState?.performance || {};
  const percentiles = numericPercentiles(clientElapsed);
  const timingLines = SAFE_SERVER_TIMINGS.flatMap((key) => {
    const value = performanceData?.timings?.[key];
    if (!value || !Number.isFinite(value.count) || value.count <= 0) return [];
    return [`timing_${key}: n=${safeInt(value.count)} p50<=${safeQuantile(value.p50UpperMs)}ms p95<=${safeQuantile(value.p95UpperMs)}ms mean=${safeInt(value.meanMs)}ms max=${safeInt(value.maxMs)}ms`];
  });
  const counterLines = SAFE_SERVER_COUNTERS.map((key) => `perf_${key}: ${safeInt(performanceData?.counters?.[key])}`);
  const clientTimingLines = SAFE_CLIENT_TIMINGS.map((key) => {
    const value = clientTiming?.[key] || {};
    return `clientTiming_${key}: n=${safeInt(value.count)} sampled=${safeInt(value.sampled)} p50=${safeInt(value.p50Ms)}ms p95=${safeInt(value.p95Ms)}ms`;
  });
  const modes = { httpFirst: { completed: 0, withImage: 0 }, browserFirst: { completed: 0, withImage: 0 } };
  for (const item of previews) {
    if (item.state !== "ready" && item.state !== "failed") continue;
    const key = item.previewMode === "browser-first" ? "browserFirst" : "httpFirst";
    modes[key].completed += 1;
    if (item.image || item.images?.length) modes[key].withImage += 1;
  }
  return [
    "Link Preview App v2.9.0 — privacy-safe diagnostic summary",
    `Capture time: ${capturedAt.toISOString()}`,
    `Workspace: ${workspaceLoaded ? "ready" : "restoring"}`,
    `Processing: ${processing ? "active" : "idle"}`,
    `Selected thumbnail method: ${previewMode === "browser-first" ? "browser-first" : "http-first"}`,
    `Mode HTTP-first completed: ${modes.httpFirst.completed}`,
    `Mode HTTP-first with candidate: ${modes.httpFirst.withImage}`,
    `Mode browser-first completed: ${modes.browserFirst.completed}`,
    `Mode browser-first with candidate: ${modes.browserFirst.withImage}`,
    ...Object.entries(counts).map(([name, value]) => `${name}: ${value}`),
    ...Object.entries(statuses).map(([name, value]) => `${name}: ${value}`),
    ...Object.entries(failures).map(([name, value]) => `${name}: ${value}`),
    ...Object.entries(stages).map(([name, value]) => `${name}: ${value}`),
    ...Object.entries(preflightFailures).map(([name, value]) => `${name}: ${value}`),
    ...Object.entries(preflightStages).map(([name, value]) => `${name}: ${value}`),
    ...Object.entries(methods).map(([name, value]) => `method_${name}: ${value}`),
    `Mean preview response: ${timed ? Math.round(totalClientMs / timed) : 0} ms`,
    `Preview client p50: ${percentiles.p50Ms} ms`,
    `Preview client p95: ${percentiles.p95Ms} ms`,
    ...timingLines,
    ...counterLines,
    ...clientTimingLines,
    `Diagnostic timing scope: bucketed backend totals, last ${512} visible image samples; measurements persist only in Sandbox RAM.`,
    `DNS queued: ${Number(dns.queued) || 0}`,
    `DNS fresh/s: ${Number(dns.recentFreshLookupsPerSecond) || 0}`,
    `DNS errors: ${Number(dns.errors) || 0}`,
    `HTTP active: ${Number(http.active) || 0}`,
    `HTTP queued: ${Number(http.queued) || 0}`,
    `Backend transfer cap KiB/s: ${Math.round((Number(traffic.byteBudget?.bytesPerSecond) || 0) / 1024)}`,
    `Outbound start gap ms: ${Number(traffic.outboundStartGapMs) || 0}`,
    `Per-host start gap ms: ${Number(traffic.perHostStartGapMs) || 0}`,
    `Backend bytes: ${Number(traffic.backendResponseBytesTotal) || 0}`,
    `Browser proxy bytes: ${Number(traffic.browserProxyBytesTotal) || 0}`,
    "Contains fixed categories, aggregate counts and timestamps only.",
    "Contains no URLs, domains, titles, IDs, free-text errors or extracted content."
  ].join("\n");
}
