import { bodyRadii } from "../../geometry/bodies.ts";
import { AvatarController } from "../controller.ts";
import { MOOD_TARGETS } from "../moods.ts";
import { createNoise } from "../noise.ts";
import { ENV, INPUT } from "../test-support.ts";
import { describeCharacterContract } from "./contract.test-support.ts";
import { drop } from "./drop.ts";
import { describe, expect, spyOn, test } from "bun:test";

describeCharacterContract("drop");

const base = bodyRadii("drop", 0);
const TIP = 54;
const SIDE = 0;
const BOTTOM = 18;

describe("drop character", () => {
  test("a listening drop reuses its outline until a jump stirs it", () => {
    const avatar = new AvatarController(7, { ...INPUT, body: "drop", ambient: "subtle" }, 0);
    const rest = avatar.still(0, ENV);
    const outline = spyOn(drop, "outline");
    try {
      const paths = new Set<string>();
      for (let i = 0; i <= 300; i++) paths.add(avatar.frame((i * 1000) / 30, ENV).body);
      expect(paths).toEqual(new Set([rest.body]));
      expect(outline).not.toHaveBeenCalled();
      avatar.play("jump", 10_000);
      for (let i = 1; i <= 30; i++) paths.add(avatar.frame(10_000 + (i * 1000) / 30, ENV).body);
      expect(paths.size).toBeGreaterThan(5);
    } finally {
      outline.mockRestore();
    }
  });

  test("flex stretches or splats the tip and sides while the belly that holds the face stays put", () => {
    const outline = drop.outline!;
    const long = outline(base, { clock: 0, flex: 1 });
    const splat = outline(base, { clock: 0, flex: -1 });
    expect(long[TIP]!).toBeGreaterThan(base[TIP]! * 1.08);
    expect(long[SIDE]!).toBeLessThan(base[SIDE]!);
    expect(splat[TIP]!).toBeLessThan(base[TIP]! * 0.92);
    expect(splat[SIDE]!).toBeGreaterThan(base[SIDE]!);
    for (const flex of [-1, 0, 1]) {
      for (let clock = 0; clock < 20; clock += 0.5) {
        const radii = outline(base, { clock, flex });
        expect(Math.abs(radii[BOTTOM]! / base[BOTTOM]! - 1)).toBeLessThan(0.01);
      }
    }
  });

  test("a jump lands in a wide splat that springs back past round before it rests", () => {
    const jump = drop.motions!.jump!;
    const samples = Array.from({ length: 401 }, (_, i) => jump.delta(i / 400, { x: 0, y: 0 }));
    const airborne = samples.findIndex((d) => (d.hop ?? 0) > 1);
    const touchdown = samples.findIndex((d, i) => i > airborne && (d.hop ?? 0) === 0);
    const after = samples.slice(touchdown);
    const splat = after.reduce((low, d) => Math.min(low, d.flex ?? 0), 0);
    const splatAt = after.findIndex((d) => d.flex === splat);
    expect(splat).toBeLessThan(-0.5);
    expect(after[splatAt]!.squashY!).toBeLessThan(-0.1);
    expect(Math.max(...after.slice(splatAt).map((d) => d.flex ?? 0))).toBeGreaterThan(0.15);
    // At the top of the arc it falls round, not stretched.
    const apex = samples.reduce((top, d) => ((d.hop ?? 0) > (top.hop ?? 0) ? d : top));
    expect(Math.abs(apex.flex ?? 0)).toBeLessThan(0.05);
  });

  test("happy hops pull the drop long in the air and splat it on each landing", () => {
    const happy = drop.moods!.happy!;
    for (let t = 0; t < 4; t += 0.02) {
      const shared = MOOD_TARGETS.happy(t, createNoise(7), "lively");
      const pose = happy(shared, t, createNoise(7), "lively");
      if ((shared.hop ?? 0) > 3) expect(pose.flex!).toBeGreaterThan(0.2);
      if ((shared.squashY ?? 1) < 0.96) expect(pose.flex!).toBeLessThan(-0.4);
    }
  });

  test("a calm drop keeps its rest outline; a stirred one leans its tip from side to side", () => {
    const outline = drop.outline!;
    for (let clock = 0; clock < 20; clock += 0.25)
      expect(outline(base, { clock, flex: 0 })).toEqual([...base]);
    const left = TIP - 6;
    const right = TIP + 6;
    const leans = new Set<number>();
    for (let clock = 0; clock < 20; clock += 0.25) {
      const radii = outline(base, { clock, flex: 0.5 });
      const lean = radii[right]! / base[right]! - radii[left]! / base[left]!;
      if (Math.abs(lean) > 0.03) leans.add(Math.sign(lean));
    }
    expect([...leans].sort((a, b) => a - b)).toEqual([-1, 1]);
  });
});
