/**
 * How far a value wandered over the last `windowMs` (max − min), for
 * /dev/camera's jitter-by-stage readout: on a still hand (or a frozen frame)
 * every stage should stay put, so the stage where the spread jumps is the
 * one adding the jitter.
 */
export class Spread {
  private samples: { t: number; v: number }[] = [];
  private windowMs: number;

  constructor(windowMs = 2000) {
    this.windowMs = windowMs;
  }

  push(value: number | null, timeMs: number) {
    if (value !== null && Number.isFinite(value)) this.samples.push({ t: timeMs, v: value });
    while (this.samples.length && timeMs - this.samples[0].t > this.windowMs) this.samples.shift();
  }

  /** max − min over the window, or null with fewer than two samples. */
  get(): number | null {
    if (this.samples.length < 2) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const { v } of this.samples) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return hi - lo;
  }

  /** Samples in the window (for counting events pushed as 1s). */
  get count(): number {
    return this.samples.length;
  }

  reset() {
    this.samples = [];
  }
}
