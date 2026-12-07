import { hashSeed } from "../config/generate.ts";
import { BODIES } from "../config/presets.ts";
import { PROFILE_SAMPLES, LUMEN_FACE_SCALE, profileAngle, bodyGeometry } from "./bodies.ts";
import { describe, expect, test } from "bun:test";

describe("bodyGeometry", () => {
  test.each([
    "heart",
    "snowflake",
    "crystal",
    "star",
    "clover",
    "flower",
    "diamond",
    "gear",
  ] as const)("%s keeps its face core inside every valley and tip", (body) => {
    const profile = bodyGeometry(body);
    const core =
      profile.faceRadius ?? Math.min(profile.extentX, profile.extentY) * (profile.faceScale ?? 1);
    expect(core).toBeLessThan(Math.min(...profile.radii));
    expect(core).toBeGreaterThan(0.5);
  });
  test("heart has two lobes, a top notch, and a downward tip", () => {
    const { radii } = bodyGeometry("heart");
    expect(radii[54]).toBeLessThan(radii[45] ?? 0);
    expect(radii[54]).toBeLessThan(radii[63] ?? 0);
    expect(radii[18]).toBeGreaterThan(radii[54] ?? 0);
    radii.forEach((r, i) => {
      expect(r).toBeCloseTo(radii[(36 - i + 72) % 72] ?? 0, 3);
    });
  });
  test("heart eyes keep close to the regular eye size without enlarging the safe face area", () => {
    const heart = bodyGeometry("heart");
    expect(heart.faceScale).toBeGreaterThanOrEqual(0.9);
    expect(heart.faceRadius).toBeLessThan(Math.min(...heart.radii));
  });

  test("snowflake has six broad arms with a safe face core", () => {
    const { radii } = bodyGeometry("snowflake");
    expect(Math.min(...radii)).toBeGreaterThan(0.55);
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.25);
    radii.forEach((r, i) => {
      expect(r).toBeCloseTo(radii[(i + 12) % 72] ?? 0, 3);
    });
  });

  test("crystal is upright, symmetric, and different from prism and hexagon", () => {
    const crystal = bodyGeometry("crystal");
    expect(crystal.extentY).toBeGreaterThan(crystal.extentX);
    expect(crystal.radii).not.toEqual(bodyGeometry("prism").radii);
    expect(crystal.radii).not.toEqual(bodyGeometry("hexagon").radii);
    crystal.radii.forEach((r, i) => {
      expect(r).toBeCloseTo(crystal.radii[(36 - i + 72) % 72] ?? 0, 3);
    });
  });
  const symmetry = (radii: readonly number[], fold: number) =>
    radii.forEach((r, i) => {
      expect(r).toBeCloseTo(radii[(i + PROFILE_SAMPLES / fold) % PROFILE_SAMPLES] ?? 0, 3);
    });
  const valleys = (radii: readonly number[]) =>
    radii.filter(
      (r, i) => r < (radii[(i + 71) % 72] ?? 0) - 1e-6 && r <= (radii[(i + 1) % 72] ?? 0) + 1e-6,
    ).length;

  test("cloud is wide, has a flat base, and has three bumps on top", () => {
    const { radii, extentX, extentY, bottom } = bodyGeometry("cloud");
    expect(extentX).toBeGreaterThan(extentY * 1.3);
    // Along a flat base every point has the same height.
    for (const i of [14, 16, 18, 20, 22]) {
      expect((radii[i] ?? 0) * Math.sin(profileAngle(i))).toBeCloseTo(bottom, 1);
    }
    // Two dips in the upper half separate the three bumps.
    const dips = radii.filter(
      (r, i) => i > 36 && i < 71 && r < (radii[i - 1] ?? 0) && r <= (radii[i + 1] ?? 0),
    );
    expect(dips).toHaveLength(2);
  });

  test("star has five soft points with one at the top", () => {
    const { radii } = bodyGeometry("star");
    expect(valleys(radii)).toBe(5);
    expect(radii[54]).toBeCloseTo(Math.max(...radii), 6);
    expect(Math.min(...radii) / Math.max(...radii)).toBeLessThan(0.75);
  });

  test("clover has four lobes and stands on two of them", () => {
    const { radii } = bodyGeometry("clover");
    symmetry(radii, 4);
    expect(valleys(radii)).toBe(4);
    expect(radii[18]).toBeCloseTo(Math.min(...radii), 6);
    expect(radii[9]).toBeCloseTo(Math.max(...radii), 6);
  });

  test("flower has eight petals, shallower than the clover's lobes", () => {
    const { radii } = bodyGeometry("flower");
    const clover = bodyGeometry("clover").radii;
    symmetry(radii, 8);
    expect(valleys(radii)).toBe(8);
    expect(Math.min(...radii) / Math.max(...radii)).toBeGreaterThan(
      Math.min(...clover) / Math.max(...clover),
    );
  });

  test("shield has a wide top and narrows to a point at the bottom", () => {
    const { radii } = bodyGeometry("shield");
    const halfWidth = (i: number) => Math.abs((radii[i] ?? 0) * Math.cos(profileAngle(i)));
    expect(halfWidth(63)).toBeGreaterThan(halfWidth(9) * 1.2);
    expect(radii[18]).toBeGreaterThan(radii[54] ?? 0);
    radii.forEach((r, i) => {
      expect(r).toBeCloseTo(radii[(36 - i + 72) % 72] ?? 0, 3);
    });
  });

  test("egg is tall, with its widest part below the middle", () => {
    const { radii, extentX, extentY } = bodyGeometry("egg");
    expect(extentY).toBeGreaterThan(extentX * 1.15);
    const halfWidth = (i: number) => Math.abs((radii[i] ?? 0) * Math.cos(profileAngle(i)));
    expect(halfWidth(6)).toBeGreaterThan(halfWidth(66));
  });

  test("diamond is a square on its corner, as wide as it is tall", () => {
    const { radii, extentX, extentY } = bodyGeometry("diamond");
    symmetry(radii, 4);
    expect(extentX).toBeCloseTo(extentY, 3);
    expect(radii[0]).toBeCloseTo(Math.max(...radii), 6);
    expect(radii[9]).toBeCloseTo(Math.min(...radii), 6);
    expect(radii).not.toEqual(bodyGeometry("crystal").radii);
  });

  test("gear has eight flat teeth around a round core, with a tooth at the top", () => {
    const { radii } = bodyGeometry("gear");
    symmetry(radii, 8);
    expect(radii[54]).toBeCloseTo(Math.max(...radii), 6);
    // A flat tooth and a flat gap each span more than one sample.
    expect(radii[55]).toBeCloseTo(radii[54] ?? 0, 6);
    expect(radii[58]).toBeCloseTo(Math.min(...radii), 6);
    expect(radii[59]).toBeCloseTo(radii[58] ?? 0, 6);
    expect(radii).not.toEqual(bodyGeometry("flower").radii);
  });

  test("the original six body geometries stay unchanged", () => {
    const fixtures = [
      ["circle", 2613968594],
      ["squircle", 236654984],
      ["pill", 3104393664],
      ["blob", 791386461],
      ["drop", 1617970135],
      ["hexagon", 2892256177],
    ] as const;
    for (const [body, fingerprint] of fixtures) {
      expect(hashSeed(JSON.stringify(bodyGeometry(body)))).toBe(fingerprint);
    }
  });

  test("Prism has a softened upward tip and Lumen has a smaller round face core", () => {
    const prism = bodyGeometry("prism");
    expect(prism.radii[54]).toBeGreaterThan(prism.radii[18] ?? 0);
    expect(bodyGeometry("lumen").radii.every((radius) => radius === LUMEN_FACE_SCALE)).toBe(true);
    expect(bodyGeometry("lumen").faceScale).toBe(LUMEN_FACE_SCALE);
  });
  test.each([...BODIES])("%s fits the unit box and has no collapsed points", (body) => {
    const { radii, extentX, extentY, faceScale } = bodyGeometry(body);
    expect(radii).toHaveLength(PROFILE_SAMPLES);
    expect(Math.max(extentX, extentY)).toBeCloseTo(1, 2);
    expect(Math.min(...radii)).toBeGreaterThan(0.5 * (faceScale ?? 1));
  });

  test("the pill is wider than it is tall", () => {
    const { extentX, extentY } = bodyGeometry("pill");
    expect(extentX / extentY).toBeCloseTo(1 / 0.7, 1);
  });

  test("the drop's tip points up", () => {
    const { radii } = bodyGeometry("drop");
    const top = radii.findIndex((_, i) => Math.abs(profileAngle(i) - (Math.PI * 3) / 2) < 1e-9);
    const side = 0;
    expect(radii[top]).toBeGreaterThan(radii[side] ?? 0);
  });

  test("the hexagon has six-fold symmetry", () => {
    const { radii } = bodyGeometry("hexagon");
    const sixth = PROFILE_SAMPLES / 6;
    radii.forEach((r, i) => {
      expect(r).toBeCloseTo(radii[(i + sixth) % PROFILE_SAMPLES] ?? 0, 3);
    });
  });
});
