// Single-consumer recovery queue fed while the bulk HTTP pass is still running.
// Only bounded same-host samples are attempted until public poster recovery works.
// This scheduler intentionally does not create extra network worker capacity.
export class IncrementalPreviewRecovery {
  constructor({ run, onDeferred, hostKey, shouldContinue, maxProbes = 3, betweenAttemptsMs = 900, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.run = run;
    this.onDeferred = onDeferred;
    this.hostKey = hostKey;
    this.shouldContinue = shouldContinue;
    this.maxProbes = maxProbes;
    this.betweenAttemptsMs = betweenAttemptsMs;
    this.wait = wait;
    this.queue = [];
    this.hosts = new Map();
    this.closed = false;
    this.stopped = false;
    this.wake = null;
    this.processed = 0;
    this.deferred = 0;
  }
  add(item) {
    if (this.closed) throw new Error('recovery_queue_closed');
    this.queue.push(item);
    this.wake?.();
  }
  finishAdding() {
    this.closed = true;
    this.wake?.();
  }
  stopAfterCurrent() {
    this.stopped = true;
    this.closed = true;
    // Unstarted requests must not be launched after a stop action.
    this.queue.length = 0;
    this.wake?.();
  }
  async next() {
    while (this.queue.length === 0 && !this.closed) {
      await new Promise((resolve) => { this.wake = resolve; });
      this.wake = null;
    }
    return this.queue.shift() || null;
  }
  async drain() {
    let previousAttempt = false;
    while (true) {
      const item = await this.next();
      if (!item || this.stopped) return;
      const key = this.hostKey(item) || '__invalid__';
      if (!this.hosts.has(key)) this.hosts.set(key, { attempts: 0, publicPreviewWorks: false, blocked: false });
      const state = this.hosts.get(key);
      if (state.blocked) {
        this.deferred++;
        await this.onDeferred(item, state.attempts);
        continue;
      }
      if (previousAttempt && this.betweenAttemptsMs > 0) await this.wait(this.betweenAttemptsMs);
      previousAttempt = true;
      let result;
      try { result = await this.run(item); }
      catch { result = { clientOk: false, image: null, browserFallbackError: 'recovery_worker_failed' }; }
      state.attempts++;
      this.processed++;
      if (result?.clientOk && result.image) {
        state.publicPreviewWorks = true;
      } else if (!state.publicPreviewWorks && !this.shouldContinue(result, state.attempts, this.maxProbes)) {
        state.blocked = true;
      }
    }
  }
}
