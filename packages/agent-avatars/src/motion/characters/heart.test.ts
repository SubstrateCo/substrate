import type { Mood } from "../../config/presets.ts";
import { bodyGeometry } from "../../geometry/bodies.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { heart } from "./heart.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("heart");

const STEP = 1 / 240;

function flexAt(mood: Mood, t: number): number {
  const shared = MOOD_TARGETS[mood](t, createNoise(7), "lively");
  return heart.moods?.[mood]?.(shared, t, createNoise(7), "lively").flex ?? 0;
}

/** Times where a series has a local peak above `floor`. */
function peaks(series: (t: number) => number, until: number, floor: number): number[] {
  const out: number[] = [];
  for (let t = STEP; t < until; t += STEP) {
    const v = series(t);
    if (v > floor && v > series(t - STEP) && v >= series(t + STEP)) out.push(t);
  }
  return out;
}

describe("heart", () => {
  test("in love the body beats with the eyes, lub and dub at the same moments", () => {
    const eyes = (t: number) => MOOD_TARGETS.love(t, createNoise(7), "lively").eyeScale ?? 1;
    const body = (t: number) => flexAt("love", t);
    const eyePeaks = peaks(eyes, 6.6, 1.15);
    const bodyPeaks = peaks(body, 6.6, 0.2);
    // Two beats a period: a lub and a dub, six periods.
    expect(bodyPeaks).toHaveLength(12);
    expect(bodyPeaks.length).toBe(eyePeaks.length);
    for (let i = 0; i < bodyPeaks.length; i++)
      expect(Math.abs(bodyPeaks[i]! - eyePeaks[i]!)).toBeLessThan(0.01);
  });

  test("the beat rate and strength follow the mood: slow at rest, fast when happy, faint asleep", () => {
    const strongest = (mood: Mood) => {
      let most = 0;
      for (let t = 0; t < 12; t += STEP) most = Math.max(most, Math.abs(flexAt(mood, t)));
      return most;
    };
    // The dub is softer than the lub, so a floor near the strongest peak counts only lubs.
    const lubs = (mood: Mood) => peaks((t) => flexAt(mood, t), 12, 0.8 * strongest(mood)).length;
    expect(lubs("waiting")).toBe(8);
    expect(lubs("happy")).toBe(13);
    expect(strongest("happy")).toBeGreaterThan(2 * strongest("waiting"));
    expect(strongest("asleep")).toBeLessThan(0.12);
  });

  test("surprise thumps once, misses the next beat, then races; confusion misses every third beat", () => {
    const surprised = peaks((t) => flexAt("surprised", t), 4, 0.25);
    expect(surprised[0]!).toBeLessThan(0.2);
    expect(surprised[1]!).toBeGreaterThan(1);
    // Racing: lubs 0.75 s apart.
    const racing = surprised.slice(1).filter((_, i) => i % 2 === 0);
    for (let i = 1; i < racing.length; i++)
      expect(racing[i]! - racing[i - 1]!).toBeCloseTo(0.75, 2);

    const confusedLubs = peaks((t) => flexAt("confused", t), 3.9, 0.3);
    // Beats due at 0, 1.3 and 2.6 s: the third is missed.
    expect(confusedLubs.map(Math.round)).toEqual([0, 1]);
  });

  test("swelling fills the notch and flanks while the point stays planted; squeezing pulls in to the face core", () => {
    const base = bodyGeometry("heart").radii;
    const core = bodyGeometry("heart").faceRadius!;
    const tip = base.indexOf(Math.max(...base.slice(0, 36)));
    const notch = base.indexOf(Math.min(...base.slice(36)));
    const swollen = heart.outline!(base, { clock: 0, flex: 1 });
    const squeezed = heart.outline!(base, { clock: 0, flex: -1 });
    expect(swollen[tip]).toBeCloseTo(base[tip]!, 6);
    expect(squeezed[tip]).toBeCloseTo(base[tip]!, 6);
    expect(swollen[notch]! - base[notch]!).toBeGreaterThan(0.1);
    expect(Math.max(...swollen)).toBeLessThanOrEqual(Math.max(...base));
    const lobe = base.indexOf(Math.max(...base));
    expect(squeezed[lobe]!).toBeLessThan(base[lobe]! - 0.15);
    expect(Math.min(...squeezed)).toBeGreaterThanOrEqual(core);
  });
});
