import { bodyRadii } from "../../geometry/bodies.ts";
import { Spring } from "../spring.ts";
import { blob } from "./blob.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { describe, expect, spyOn, test } from "bun:test";

describeCharacterContract("blob");

const RIGHT = 0;
const BOTTOM = 18;
const TOP = 54;
/** Low on the right side, where a pool spreads most. */
const LOW_SIDE = 3;

describe("blob character", () => {
  test("pooling sinks the top and spreads the low sides, but the bottom stays on the floor", () => {
    const outline = blob.outline!;
    for (const clock of [0, 1.3, 4.7]) {
      const base = bodyRadii("blob", clock);
      const change = (flex: number, i: number) =>
        (outline(base, { clock, flex })[i] ?? 0) / (base[i] ?? 1) - 1;
      expect(change(1, TOP)).toBeLessThan(-0.06);
      expect(change(1, LOW_SIDE)).toBeGreaterThan(0.03);
      expect(change(1, RIGHT)).toBeGreaterThan(0.02);
      expect(Math.abs(change(1, BOTTOM))).toBeLessThan(0.02);
      // Pulled up, it stretches thin instead.
      expect(change(-1, TOP)).toBeGreaterThan(0.06);
      expect(change(-1, RIGHT)).toBeLessThan(-0.02);
    }
  });

  test("a jump pools before launch, leaves stretched thin, and lands in a wobble that dies away", () => {
    const jump = blob.motions!.jump!;
    const at = (p: number) => jump.delta(p, { x: 0, y: 0 });
    const samples = Array.from({ length: 401 }, (_, i) => at(i / 400));
    const peak = samples.reduce((best, d) => ((d.hop ?? 0) > (best.hop ?? 0) ? d : best));
    const launch = samples.findIndex((d) => (d.hop ?? 0) > 0);
    const landing = samples.findLastIndex((d) => (d.hop ?? 0) > 0) + 1;

    const crouch = Math.max(...samples.slice(0, launch).map((d) => d.flex ?? 0));
    expect(crouch).toBeGreaterThan(0.6);
    expect(peak.flex ?? 0).toBeLessThan(-0.4);
    expect(peak.squashY ?? 0).toBeGreaterThan(0);

    const after = samples.slice(landing).map((d) => d.flex ?? 0);
    const crossings = after.filter((f, i) => i > 0 && Math.sign(f) !== Math.sign(after[i - 1]!));
    expect(crossings.length).toBeGreaterThanOrEqual(2);
    const half = Math.floor(after.length / 2);
    const early = Math.max(...after.slice(0, half).map(Math.abs));
    const late = Math.max(...after.slice(half).map(Math.abs));
    expect(early).toBeGreaterThan(0.6);
    expect(late).toBeLessThan(early / 2);
  });

  test("its jelly overshoots a new shape, swings back, then settles within two seconds", () => {
    for (const key of ["flex", "squashY"] as const) {
      const spring = new Spring(0, blob.springs![key]!);
      let highest = 0;
      let lowestAfterPeak = Infinity;
      for (let t = 0; t < 2; t += 1 / 60) {
        const value = spring.step(1, 1 / 60);
        if (value > highest) highest = value;
        else lowestAfterPeak = Math.min(lowestAfterPeak, value);
      }
      expect(highest).toBeGreaterThan(1.2);
      expect(lowestAfterPeak).toBeLessThan(0.98);
      expect(Math.abs(spring.value - 1)).toBeLessThan(0.02);
    }
  });

  test("moving blob outlines reuse precomputed wave tables and short-circuit when calm", () => {
    const outline = blob.outline!;
    const warm = bodyRadii("blob", 0.5);
    outline(warm, { clock: 0.5, flex: 0.4 });
    const sin = spyOn(Math, "sin");
    const cos = spyOn(Math, "cos");
    try {
      const calmBase = bodyRadii("blob", 1.5);
      expect(outline(calmBase, { clock: 1.5, flex: 0 })).toBe(calmBase);
      expect(sin.mock.calls.length + cos.mock.calls.length).toBeLessThanOrEqual(6);

      sin.mockClear();
      cos.mockClear();
      const activeBase = bodyRadii("blob", 2.5);
      const flexed = outline(activeBase, { clock: 2.5, flex: 0.5 });
      expect(flexed).not.toBe(activeBase);
      expect(sin.mock.calls.length + cos.mock.calls.length).toBeLessThanOrEqual(8);
    } finally {
      sin.mockRestore();
      cos.mockRestore();
    }
  });
});
