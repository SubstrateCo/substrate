import type { AmbientLevel } from "../config/presets.ts";

interface Point {
  x: number;
  hop: number;
  z: number;
}

const ORIGIN: Point = { x: 0, hop: 0, z: 0 };
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));
const progress = (value: number) => Math.max(0, Math.min(1, value));
const ease = (p: number) => p * p * p * (10 - 15 * p + 6 * p * p);

export class SpaceMotion {
  private from: Point = { ...ORIGIN };
  private to: Point = { ...ORIGIN };
  private last: Point = { ...ORIGIN };
  private near = false;
  private start: number;
  private end: number;
  private restEnd = Infinity;

  constructor(
    private readonly random: () => number,
    now: number,
    private readonly phase: number,
    private mode: AmbientLevel,
  ) {
    this.start = now - 1200;
    this.end = now;
    if (mode !== "off") this.plan(now);
  }

  private plan(now: number): void {
    const lively = this.mode === "lively";
    let radius = 4 + this.random() * 2;
    let z = -(0.1 + this.random() * 0.02);
    if (lively) {
      radius = 7 + this.random() * 2;
      z = -(0.16 + this.random() * 0.04);
    }
    if (this.near) {
      radius = 1 + this.random();
      z = 0.06 + this.random() * 0.02;
      if (lively) {
        radius = 2 + this.random();
        z = 0.09 + this.random() * 0.03;
      }
    }
    const angle = this.random() * Math.PI * 2;
    this.to = { x: Math.cos(angle) * radius, hop: Math.sin(angle) * radius, z };
    this.start = now;
    this.end = now + 2000 + this.random() * 2000;
    let rest = 2000 + this.random() * 3000;
    if (lively) rest = 1000 + this.random() * 2000;
    this.restEnd = this.end + rest;
  }

  sample(now: number, mode: AmbientLevel) {
    if (mode !== this.mode) {
      this.from = { ...this.last };
      this.mode = mode;
      this.near = false;
      this.start = now;
      this.end = now + 1200;
      this.restEnd = Infinity;
      if (mode !== "off") this.plan(now);
    }
    if (mode === "off") {
      const blend = ease(progress((now - this.start) / 1200));
      const t = now / 1000;
      this.last = {
        x: this.from.x * (1 - blend) + Math.sin(t * 0.17 + this.phase) * 0.45 * blend,
        hop: this.from.hop * (1 - blend) + Math.cos(t * 0.13 + this.phase) * 0.35 * blend,
        z: this.from.z * (1 - blend) + Math.sin(t * 0.11 + this.phase) * 0.008 * blend,
      };
      return { ...this.last, yaw: 0, pitch: 0, roll: 0 };
    }
    while (now >= this.restEnd) {
      this.from = this.to;
      this.near = !this.near;
      this.plan(this.restEnd);
    }
    const duration = this.end - this.start;
    const p = progress((now - this.start) / duration);
    const blend = ease(p);
    this.last = {
      x: this.from.x + (this.to.x - this.from.x) * blend,
      hop: this.from.hop + (this.to.hop - this.from.hop) * blend,
      z: this.from.z + (this.to.z - this.from.z) * blend,
    };
    const ahead = progress((now + 120 - this.start) / duration);
    const speed = (30 * ahead * ahead * (1 - ahead) ** 2) / (duration / 1000);
    const vx = (this.to.x - this.from.x) * speed;
    const vy = (this.to.hop - this.from.hop) * speed;
    return {
      ...this.last,
      yaw: clamp(vx * 0.025, 0.1),
      pitch: clamp(-vy * 0.025, 0.08),
      roll: clamp(vx * 0.015, 0.08),
    };
  }
}
