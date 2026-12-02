// In-memory, process-local transfer pacing. This caps bytes from ordinary backend
// responses; it does not inspect or retain response content or destination names.
export class ByteRateBudget {
  constructor({ bytesPerSecond = 512 * 1024, burstBytes = 1024 * 1024, clock = () => Date.now(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    if (!(bytesPerSecond > 0) || !(burstBytes > 0)) throw new Error('invalid_byte_budget');
    this.bytesPerSecond = bytesPerSecond;
    this.burstBytes = burstBytes;
    this.clock = clock;
    this.wait = wait;
    this.nextAvailableAt = Number.NEGATIVE_INFINITY;
    this.totalPacedBytes = 0;
    this.totalWaitMs = 0;
  }
  async take(rawBytes) {
    const bytes = Math.max(0, Number(rawBytes) || 0);
    if (!bytes) return 0;
    const now = this.clock();
    const burstMs = this.burstBytes * 1000 / this.bytesPerSecond;
    const availableAt = Math.max(now - burstMs, this.nextAvailableAt);
    const completionAt = availableAt + bytes * 1000 / this.bytesPerSecond;
    this.nextAvailableAt = completionAt;
    const delay = Math.max(0, Math.ceil(completionAt - now));
    this.totalPacedBytes += bytes;
    this.totalWaitMs += delay;
    if (delay) await this.wait(delay);
    return delay;
  }
  status() {
    return { bytesPerSecond: this.bytesPerSecond, burstBytes: this.burstBytes, totalPacedBytes: this.totalPacedBytes, totalWaitMs: Math.round(this.totalWaitMs) };
  }
}
