import { bodyRadii } from "../../geometry/bodies.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { snowflake } from "./snowflake.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("snowflake");

const base = bodyRadii("snowflake", 0);
const motions = snowflake.motions!;
const sample = (name: keyof typeof motions, steps = 2000) =>
  Array.from({ length: steps + 1 }, (_, i) => motions[name]!.delta(i / steps, { x: 0.5, y: 0 }));

describe("snowflake", () => {
  test("the arms turn as one rigid crystal, and one arm step brings back the rest outline", () => {
    const least = Math.min(...base);
    const most = Math.max(...base);
    for (let clock = 0; clock < 30; clock += 0.7) {
      for (const flex of [-1.4, -0.3, 0, 0.6, 1.4]) {
        const radii = snowflake.outline!(base, { clock, flex });
        expect(Math.min(...radii)).toBeGreaterThan(least - 0.005);
        expect(Math.max(...radii)).toBeLessThan(most + 0.005);
      }
    }
    const moved = snowflake.outline!(base, { clock: 10, flex: 0 });
    expect(Math.max(...moved.map((r, i) => Math.abs(r - (base[i] ?? 0))))).toBeGreaterThan(0.1);
    const stepped = snowflake.outline!(base, { clock: 24, flex: 0 });
    stepped.forEach((r, i) => expect(r).toBeCloseTo(base[i] ?? 0, 6));
  });

  test("the jump rises on a breath and falls like a leaf, swinging side to side", () => {
    const frames = sample("jump");
    const hops = frames.map((d) => d.hop ?? 0);
    const top = Math.max(...hops);
    const peak = hops.findIndex((hop) => hop >= 0.95 * top);
    expect(hops.length - peak).toBeGreaterThan(3 * peak);
    let swings = 0;
    let side = 0;
    for (let i = peak; i < frames.length; i++) {
      const now = frames[i]!.x ?? 0;
      if (Math.abs(now) > 1 && Math.sign(now) !== side) {
        if (side !== 0) swings++;
        side = Math.sign(now);
      }
      // The arms rock with the swing, so the face never tips with it.
      if (Math.abs(now) > 1) expect(Math.sign(frames[i]!.flex ?? 0)).toBe(Math.sign(now));
    }
    expect(swings).toBeGreaterThanOrEqual(2);
  });

  test("it lands without a thud: each lift meets the ground at almost no speed", () => {
    for (const name of ["jump", "bounce", "settle", "spinBounce"] as const) {
      const steps = 4000;
      const seconds = motions[name]!.duration / steps;
      const hops = sample(name, steps).map((d) => d.hop ?? 0);
      for (let i = 1; i < hops.length; i++) {
        const fall = (hops[i - 1] ?? 0) - (hops[i] ?? 0);
        if ((hops[i] ?? 0) > 0.05 || fall <= 0) continue;
        const speed = fall / seconds;
        expect(`${name} lands at ${speed < 10 ? "under" : speed.toFixed(1)} 10 units/s`).toBe(
          `${name} lands at under 10 units/s`,
        );
      }
    }
  });

  test("a crystal keeps its shape: its moods and motions never squash it", () => {
    for (const spec of Object.values(motions)) {
      for (let i = 0; i <= 200; i++) {
        const delta = spec.delta(i / 200, { x: 0.5, y: 0 });
        expect(delta.squashX ?? 0).toBe(0);
        expect(delta.squashY ?? 0).toBe(0);
      }
    }
    for (const mood of ["happy", "surprised", "sorry"] as const) {
      for (const ambient of ["lively", "subtle"] as const) {
        for (let t = 0; t < 4; t += 0.1) {
          const shared = MOOD_TARGETS[mood](t, createNoise(7), ambient);
          const pose = snowflake.moods![mood]!(shared, t, createNoise(7), ambient);
          expect([pose.squashX, pose.squashY]).toEqual([1, 1]);
        }
      }
    }
  });
});
