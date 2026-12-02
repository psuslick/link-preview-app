// Small, bounded numeric-only latency samples from visible UI image loads.
// No URLs, titles, error strings, identifiers, or external telemetry.
const SERIES = Object.freeze(['image_loaded', 'image_failed', 'browser_queue_wait', 'initial_queue_wait']);
export function createSafeTimingSeries(maxSamples = 512) {
  const queues = Object.fromEntries(SERIES.map((name) => [name, { count: 0, values: [] }]));
  return {
    observe(name, value) {
      const row = queues[name];
      if (!row || !Number.isFinite(value) || value < 0) return;
      row.count++;
      row.values.push(Math.min(600000, Math.round(value)));
      if (row.values.length > maxSamples) row.values.shift();
    },
    snapshot() {
      return Object.fromEntries(SERIES.map((name) => {
        const row = queues[name];
        if (!row.count) return [name, { count: 0, sampled: 0 }];
        const ordered = [...row.values].sort((a, b) => a - b);
        const at = (p) => ordered[Math.max(0, Math.ceil(ordered.length * p) - 1)];
        return [name, { count: row.count, sampled: ordered.length,
          p50Ms: at(0.5), p95Ms: at(0.95), maxMs: ordered.at(-1) }];
      }));
    }
  };
}
