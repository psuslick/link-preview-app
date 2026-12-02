// Aggregate-only, RAM-resident timings. Metric names are a closed allowlist;
// callers may never supply a URL, hostname, ID, page text or arbitrary label.
// Fixed histogram buckets guarantee bounded memory even for enormous imports.
export const TIMING_NAMES = Object.freeze([
  'http_total', 'http_cooldown', 'http_image_queue', 'http_global_queue',
  'http_host_queue', 'http_start_pace', 'http_headers', 'http_headers_failed', 'http_body',
  'http_body_budget', 'browser_queue', 'browser_attempt', 'browser_launch',
  'browser_debugger', 'browser_navigation', 'browser_poster_wait',
  'browser_legacy', 'preview_total'
]);
const CUTS = Object.freeze([0, 5, 10, 25, 50, 100, 200, 350, 500, 750, 1000, 1500,
  2500, 4000, 6000, 9000, 15000, 25000, 40000, 60000, 120000, 300000]);
const ALLOWED_COUNTERS = new Set(['http_requests', 'http_attempts', 'http_timeouts', 'http_timeout_headers', 'http_timeout_body', 'http_retry_attempts', 'host_root_checks_avoided', 'http_429_503', 'browser_started', 'browser_success', 'browser_no_poster', 'browser_failed', 'image_proxy_success', 'image_proxy_failure']);

export class AggregatePerformanceMetrics {
  constructor() {
    this.samples = new Map(TIMING_NAMES.map((name) => [name, { count: 0, total: 0, max: 0, bins: Array(CUTS.length + 1).fill(0) }]));
    this.counters = Object.fromEntries([...ALLOWED_COUNTERS].map((key) => [key, 0]));
  }
  observe(name, rawMs) {
    const row = this.samples.get(name);
    if (!row || typeof rawMs !== 'number' || !Number.isFinite(rawMs) || rawMs < 0) return;
    const ms = Math.min(600000, rawMs);
    row.count++;
    row.total += ms;
    row.max = Math.max(row.max, ms);
    let idx = CUTS.findIndex((cut) => ms <= cut);
    if (idx < 0) idx = CUTS.length;
    row.bins[idx]++;
  }
  count(name) {
    if (ALLOWED_COUNTERS.has(name)) this.counters[name]++;
  }
  snapshot() {
    const timings = {};
    for (const [name, row] of this.samples) {
      if (!row.count) continue;
      const percentile = (fraction) => {
        const desired = Math.ceil(fraction * row.count);
        let current = 0;
        for (let i = 0; i < row.bins.length; i++) {
          current += row.bins[i];
          if (current >= desired) return i === CUTS.length ? '>300000' : CUTS[i];
        }
        return '>300000';
      };
      timings[name] = {
        count: row.count,
        meanMs: Math.round(row.total / row.count),
        p50UpperMs: percentile(0.5),
        p95UpperMs: percentile(0.95),
        maxMs: Math.round(row.max)
      };
    }
    return { timings, counters: { ...this.counters }, quantileMethod: 'fixed_bucket_upper_bound', scope: 'Sandbox process memory only' };
  }
}
