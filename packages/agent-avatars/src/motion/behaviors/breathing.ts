import { TAU } from "../math.ts";
import type { Pose } from "../pose.ts";

export class Breathing {
  private readonly amplitude: number;
  private readonly period: number;
  private readonly phase: number;
  private readonly modulationPeriod: number;
  private readonly modulationPhase: number;

  constructor(
    random: () => number,
    private readonly startedAt: number,
  ) {
    this.amplitude = 0.008 + random() * 0.004;
    this.period = 3.6 + random() * 1.4;
    this.phase = random() * TAU;
    this.modulationPeriod = 17 + random() * 10;
    this.modulationPhase = random() * TAU;
  }

  sample(now: number): number {
    const t = (now - this.startedAt) / 1000;
    const modulation = Math.sin((t * TAU) / this.modulationPeriod + this.modulationPhase);
    const phase = this.phase + (t * TAU) / this.period + modulation * 0.08;
    return this.amplitude * (1 + modulation * 0.08) * Math.sin(phase);
  }

  apply(pose: Pose, now: number, strength: number): void {
    const breath = this.sample(now) * strength;
    pose.squashY += breath;
    pose.squashX -= breath * 0.6;
  }
}
