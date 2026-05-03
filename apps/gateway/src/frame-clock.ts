// FrameClock — fixed-cadence tick source for the G-A frame pipeline.
//
// Drives FrameAssembler at GATEWAY_FRAME_RATE_HZ (default 30). Tracks the
// actual delivered fps in a sliding window so future G-C health reports
// (`gateway.health.v1`) can surface jitter without instrumenting every
// caller.

export type FrameTickHandler = () => void;

export interface FrameClockStats {
  rateHz: number;
  actualFps: number;
  /** Sample stddev of inter-tick gaps over the sliding window, in ms. */
  jitterMs: number;
  ticks: number;
  uptimeMs: number;
}

const DEFAULT_RATE_HZ = 30;
// Sliding window for actual-fps measurement. Long enough to absorb a few
// missed ticks; short enough to react to sustained slowdowns within ~3 s.
const FPS_WINDOW_SAMPLES = 90;

export class FrameClock {
  private rateHz: number;
  private intervalMs: number;
  private interval: ReturnType<typeof setInterval> | null = null;
  private handler: FrameTickHandler | null = null;
  private startedAt = 0;
  private tickCount = 0;
  // Ring of monotonic timestamps for the last N ticks; we report
  // actualFps as (N-1) / (lastTs - firstTs).
  private ringTimes: number[] = [];

  constructor(rateHz: number = DEFAULT_RATE_HZ) {
    this.rateHz = Math.max(1, Math.floor(rateHz));
    this.intervalMs = Math.max(1, Math.round(1000 / this.rateHz));
  }

  start(handler: FrameTickHandler): void {
    if (this.interval) return;
    this.handler = handler;
    this.startedAt = Date.now();
    this.tickCount = 0;
    this.ringTimes = [];
    this.interval = setInterval(() => this.onTick(), this.intervalMs);
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.handler = null;
  }

  /**
   * G-C.5: change tick cadence at runtime (e.g. 30 → 15 Hz under load).
   * If the clock is running, the interval is recreated with the new period.
   */
  setRateHz(rateHz: number): void {
    const next = Math.max(1, Math.floor(rateHz));
    this.rateHz = next;
    this.intervalMs = Math.max(1, Math.round(1000 / this.rateHz));
    if (this.interval && this.handler) {
      clearInterval(this.interval);
      this.interval = setInterval(() => this.onTick(), this.intervalMs);
    }
  }

  getStats(): FrameClockStats {
    const now = Date.now();
    let actualFps = 0;
    let jitterMs = 0;
    if (this.ringTimes.length >= 2) {
      const span = this.ringTimes[this.ringTimes.length - 1] - this.ringTimes[0];
      if (span > 0) {
        actualFps = ((this.ringTimes.length - 1) * 1000) / span;
      }
      // Sample stddev of inter-tick gaps. Single pass: mean, then variance.
      const n = this.ringTimes.length - 1;
      let sum = 0;
      for (let i = 1; i < this.ringTimes.length; i++) {
        sum += this.ringTimes[i] - this.ringTimes[i - 1];
      }
      const mean = sum / n;
      let varSum = 0;
      for (let i = 1; i < this.ringTimes.length; i++) {
        const d = this.ringTimes[i] - this.ringTimes[i - 1] - mean;
        varSum += d * d;
      }
      jitterMs = n > 1 ? Math.sqrt(varSum / (n - 1)) : 0;
    }
    return {
      rateHz: this.rateHz,
      actualFps: Number(actualFps.toFixed(2)),
      jitterMs: Number(jitterMs.toFixed(2)),
      ticks: this.tickCount,
      uptimeMs: this.startedAt ? now - this.startedAt : 0,
    };
  }

  private onTick(): void {
    const now = Date.now();
    this.tickCount += 1;
    this.ringTimes.push(now);
    if (this.ringTimes.length > FPS_WINDOW_SAMPLES) {
      this.ringTimes.shift();
    }
    try {
      this.handler?.();
    } catch (err) {
      console.error('[FrameClock] tick handler error:', err);
    }
  }
}
