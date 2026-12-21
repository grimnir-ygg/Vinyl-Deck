export type FpsCapValue = 30 | 60 | 120;

export function normalizeFpsCap(cap: number): FpsCapValue {
  if (cap === 30 || cap === 120) {
    return cap;
  }
  return 60;
}

/**
 * Pure rAF frame limiter. `consume(nowMs)` returns true when the current
 * animation frame should be rendered for the configured FPS cap. Leftover time
 * is carried as a sub-frame remainder, while gaps longer than two intervals
 * (hidden tab, debugger stall) render a single frame and drop the backlog.
 */
const TIME_EPSILON_MS = 1e-4;

export class FrameLimiter {
  private capValue: FpsCapValue;
  private intervalMs: number;
  private lastMs: number | null = null;
  private accumulatorMs = 0;

  constructor(cap: number = 60) {
    this.capValue = normalizeFpsCap(cap);
    this.intervalMs = 1000 / this.capValue;
  }

  get cap(): FpsCapValue {
    return this.capValue;
  }

  get interval(): number {
    return this.intervalMs;
  }

  consume(nowMs: number): boolean {
    const now = Number.isFinite(nowMs) ? nowMs : (this.lastMs ?? 0);

    if (this.lastMs === null) {
      this.lastMs = now;
      this.accumulatorMs = 0;
      return true;
    }

    const delta = Math.max(0, now - this.lastMs);
    this.lastMs = now;

    if (delta > this.intervalMs * 2) {
      this.accumulatorMs = 0;
      return true;
    }

    this.accumulatorMs += delta;

    if (this.accumulatorMs + TIME_EPSILON_MS >= this.intervalMs) {
      this.accumulatorMs = Math.max(0, this.accumulatorMs - this.intervalMs);
      return true;
    }

    return false;
  }

  setCap(cap: number): void {
    this.capValue = normalizeFpsCap(cap);
    this.intervalMs = 1000 / this.capValue;
    this.accumulatorMs = 0;
  }

  reset(): void {
    this.lastMs = null;
    this.accumulatorMs = 0;
  }
}
