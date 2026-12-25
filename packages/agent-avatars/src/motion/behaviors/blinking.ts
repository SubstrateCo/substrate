import { clamp01, smoothstepUnclamped } from "../math.ts";

const CLOSE_MS = 40;
const HOLD_MS = 25;
const OPEN_MS = 95;
const BLINK_MS = CLOSE_MS + HOLD_MS + OPEN_MS;

export class Blinking {
  private starts: number[] = [];
  private nextCluster = 0;
  private lastSample: number;
  private disabled = false;
  private value = 1;
  private release: { start: number; from: number } | null = null;

  constructor(
    private readonly random: () => number,
    now: number,
    firstDelay: number,
  ) {
    this.lastSample = now;
    this.schedule(now + firstDelay);
  }

  private interval(): number {
    return 2200 + this.random() * 3800;
  }

  private schedule(start: number): void {
    const double = this.random() < 0.18;
    const spacing = 240 + this.random() * 60;
    this.starts = double ? [start, start + spacing] : [start];
    this.nextCluster = this.starts[this.starts.length - 1]! + BLINK_MS + this.interval();
  }

  reset(now: number): void {
    this.lastSample = now;
    this.starts = [];
    this.release = null;
    this.value = 1;
    this.disabled = true;
  }

  sample(now: number, enabled: boolean): number {
    const gap = now - this.lastSample;
    this.lastSample = now;
    if (gap > 500 && enabled) {
      this.value = 1;
      this.release = null;
    }
    if (!enabled) {
      if (!this.disabled) {
        this.release = { start: now, from: this.value };
        this.starts = [];
      }
      this.disabled = true;
    } else if (this.disabled || gap > 500) {
      this.disabled = false;
      this.schedule(now + this.interval());
    }
    if (this.release) {
      const p = clamp01((now - this.release.start) / OPEN_MS);
      this.value = this.release.from + (1 - this.release.from) * smoothstepUnclamped(p);
      if (p === 1) this.release = null;
      return this.value;
    }
    this.value = 1;
    if (!enabled) return this.value;
    if (now >= this.nextCluster) this.schedule(this.nextCluster);
    for (const start of this.starts) {
      const elapsed = now - start;
      if (elapsed < 0 || elapsed >= BLINK_MS) continue;
      if (elapsed < CLOSE_MS) this.value = 1 - 0.95 * smoothstepUnclamped(elapsed / CLOSE_MS);
      else if (elapsed < CLOSE_MS + HOLD_MS) this.value = 0.05;
      else this.value = 0.05 + 0.95 * smoothstepUnclamped((elapsed - CLOSE_MS - HOLD_MS) / OPEN_MS);
      return this.value;
    }
    return this.value;
  }
}
