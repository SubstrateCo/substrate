import { seededRandom } from "../config/generate.ts";
import { fmt, fmtText } from "./path.ts";
import { expect, test } from "bun:test";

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
