import { hashSeed } from "../config/generate.ts";
import { BODIES } from "../config/presets.ts";
import { PROFILE_SAMPLES, LUMEN_FACE_SCALE, profileAngle, bodyGeometry } from "./bodies.ts";
import { describe, expect, test } from "bun:test";

describe("bodyGeometry", () => {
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
