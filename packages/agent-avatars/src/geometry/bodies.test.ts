import { hashSeed } from "../config/generate.ts";
import { BODIES } from "../config/presets.ts";
import { PROFILE_SAMPLES, LUMEN_FACE_SCALE, profileAngle, bodyGeometry } from "./bodies.ts";
import { describe, expect, test } from "bun:test";

describe("bodyGeometry", () => {
  test.each(["heart", "snowflake", "crystal"] as const)(
    "%s keeps its face core inside every valley and tip",
    (body) => {
      const profile = bodyGeometry(body);
      const core =
        profile.faceRadius ?? Math.min(profile.extentX, profile.extentY) * (profile.faceScale ?? 1);
      expect(core).toBeLessThan(Math.min(...profile.radii));
      expect(core).toBeGreaterThan(0.5);
    },
  );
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
