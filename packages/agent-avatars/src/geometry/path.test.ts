import { seededRandom } from "../config/generate.ts";
import { bodyRadii, PROFILE_SAMPLES } from "./bodies.ts";
import { fmt, fmtText, radialPath } from "./path.ts";
import { expect, spyOn, test } from "bun:test";

test("moving profiles reuse all sample directions and close at the first point", () => {
  const profiles = [bodyRadii("blob", 1), bodyRadii("blob", 2)];
  const sin = spyOn(Math, "sin");
  const cos = spyOn(Math, "cos");
  try {
    for (const radii of profiles) {
      const path = radialPath(radii, 33);
      const start = `${fmt(radii[0]! * 33)} 0`;
      expect(path).toStartWith(`M${start}C`);
      expect(path).toEndWith(` ${start}Z`);
      expect(path.match(/C/g)).toHaveLength(PROFILE_SAMPLES);
    }
    expect(sin.mock.calls.length + cos.mock.calls.length).toBe(0);
  } finally {
    sin.mockRestore();
    cos.mockRestore();
  }
});

test("fmtText writes exactly the text of fmt", () => {
  const random = seededRandom(1);
  const values = [
    // Signs, zeros, ties, whole numbers, tenths and values outside the fast range.
    0,
    -0,
    0.004,
    -0.004,
    0.005,
    -0.005,
    0.015,
    -1.005,
    2.675,
    12,
    -12,
    1.2,
    -1.2,
    1.05,
    99_999.99,
    -99_999.99,
    100_000,
    1e12,
    -1e12,
    Number.NaN,
    Infinity,
    -Infinity,
    // Every hundredth in +-1000, and reals as the geometry produces them.
    ...Array.from({ length: 200_001 }, (_, i) => (i - 100_000) / 100),
    ...Array.from({ length: 100_000 }, () => (random() - 0.5) * 200),
  ];
  const different = values.filter((value) => fmtText(value) !== `${fmt(value)}`);
  expect(different).toEqual([]);
});
