import { bodyGeometry, bodyRadii, profileAngle } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { clover } from "./clover.ts";
import { describeCharacterContract } from "./contract.ts";
import { describe, expect, test } from "bun:test";

describeCharacterContract("clover");

const BASE = bodyRadii("clover", 0);
const outline = (clock: number, flex: number) => clover.outline!(BASE, { clock, flex });
/** Samples on the four notches (right, down, left, up) and the four leaf tips. */
const NOTCHES = [0, 18, 36, 54];
const TIPS = [9, 27, 45, 63];
const STEM = 33;
/** How far below the centre the outline reaches once the drawing turns by `roll`. */
const lowest = (radii: readonly number[], roll = 0) =>
  Math.max(...radii.map((r, i) => r * Math.sin(profileAngle(i) + roll)));
/** How high a drawn body path reaches above its centre; its numbers come in x y pairs. */
const top = (path: string) =>
  -Math.min(...Array.from(path.matchAll(/-?\d+(?:\.\d+)?/g), Number).filter((_, i) => i % 2 === 1));

describe("clover", () => {
  test("the breeze moves each leaf on its own about the rest outline, never a notch", () => {
    expect(outline(0, 0)).toEqual(BASE.map((r) => expect.closeTo(r, 9)));
    const mean = BASE.map(() => 0);
    let outOfStep = 0;
    const clocks = 4000;
    for (let n = 0; n < clocks; n++) {
      const radii = outline(n * 0.05, 0);
      for (const i of NOTCHES) expect(radii[i]).toBeCloseTo(BASE[i]!, 9);
      radii.forEach((r, i) => (mean[i]! += r / clocks));
      const tips = TIPS.map((i) => radii[i]! - BASE[i]!);
      outOfStep = Math.max(outOfStep, Math.max(...tips) - Math.min(...tips));
    }
    for (const [i, r] of mean.entries())
      expect(Math.abs(r - BASE[i]!) * BODY_RADIUS).toBeLessThan(0.05);
    expect(outOfStep * BODY_RADIUS).toBeGreaterThan(0.6);
  });

  test("the leaves fold in to sleep, around the face and still standing on the floor", () => {
    const face = bodyGeometry("clover").faceRadius!;
    const folded = outline(0, -1);
    const rest = outline(0, 0);
    expect((rest[63]! - folded[63]!) * BODY_RADIUS).toBeGreaterThan(5);
    expect(folded[63]! - folded[54]!).toBeGreaterThan(0.25);
    expect(Math.min(...folded)).toBeGreaterThan(face);
    expect((lowest(rest) - lowest(folded)) * BODY_RADIUS).toBeLessThan(1.5);

    const input: ControllerInput = {
      body: "clover",
      world: "floor",
      mood: "waiting",
      eyes: "round",
      ambient: "lively",
      sleepAfter: 0,
      drowsyFor: 0,
      speaking: false,
      level: null,
    };
    const env = { lastActivity: 0, look: null };
    const awake = new AvatarController(3, input, 0).still(0, env);
    const asleep = new AvatarController(3, { ...input, mood: "asleep" }, 0).still(0, env);
    expect(top(awake.body) - top(asleep.body)).toBeGreaterThan(2.5);
  });

  test("a gust or a poke sways the plant from its base, which stays planted", () => {
    for (const name of ["wiggle", "poke"] as const) {
      const spec = clover.motions![name]!;
      let lean = 0;
      for (let p = 0; p <= 1; p += 0.005) {
        const delta = spec.delta(p, { x: 1, y: 0 });
        const roll = delta.roll ?? 0;
        lean = Math.max(lean, Math.abs(roll));
        // Where the bottom of the plant goes once the drawing turns about its centre.
        const baseX = (delta.x ?? 0) - STEM * Math.sin(roll);
        const baseY = -(delta.hop ?? 0) + STEM * Math.cos(roll) - STEM;
        expect(Math.hypot(baseX, baseY)).toBeLessThan(0.05);
      }
      expect(lean).toBeGreaterThan(0.1);
    }
  });

  test("the pinwheel spin turns once in the air and never cuts into the floor", () => {
    const spin = clover.motions!.spin!;
    const floor = lowest(outline(0, 0));
    let turned = 0;
    for (let p = 0; p <= 1; p += 0.002) {
      const delta = spin.delta(p, { x: 0, y: 0 });
      const roll = delta.roll ?? 0;
      turned = Math.max(turned, roll);
      const sink = (lowest(outline(0, delta.flex ?? 0), roll) - floor) * BODY_RADIUS;
      expect(sink - (delta.hop ?? 0)).toBeLessThan(0.5);
    }
    expect(turned).toBeCloseTo(Math.PI * 2, 2);
  });

  test("the leaves close before they open when it jumps and when it wakes", () => {
    for (const name of ["jump", "wake"] as const) {
      const spec = clover.motions![name]!;
      const flex = Array.from({ length: 201 }, (_, i) => spec.delta(i / 200, { x: 0, y: 0 }).flex!);
      expect(Math.min(...flex)).toBeLessThan(-0.5);
      expect(Math.max(...flex)).toBeGreaterThan(0.3);
      expect(flex.indexOf(Math.min(...flex))).toBeLessThan(flex.indexOf(Math.max(...flex)));
    }
    // In the jump the leaves are open at the top of the leap.
    const jump = clover.motions!.jump!;
    let top = { hop: 0, flex: 0 };
    for (let p = 0; p <= 1; p += 0.005) {
      const delta = jump.delta(p, { x: 0, y: 0 });
      if ((delta.hop ?? 0) > top.hop) top = { hop: delta.hop!, flex: delta.flex! };
    }
    expect(top.flex).toBeGreaterThan(0.5);
  });
});
