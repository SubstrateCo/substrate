import { openEyePath } from "./eyes.ts";
import { expect, test } from "bun:test";

test("zero and near-zero projected eye widths produce finite paths with asymmetric lids", () => {
  for (const width of [0, Number.MIN_VALUE, 1e-320, 1e-100, 1e-8]) {
    for (const lids of [
      [0, 0],
      [0, 0.9],
      [0.9, 0],
    ] as const) {
      const path = openEyePath(3, -2, width, 8, 1, lids[0], lids[1]);
      expect(path).not.toMatch(/NaN|Infinity/);
      expect(path.startsWith("M")).toBe(true);
      expect(path.endsWith("Z")).toBe(true);
    }
  }
});

test("normal positive-width eye drawing keeps its existing rounded and tilted lid paths", () => {
  expect(openEyePath(0, 0, 6, 8, 1, 0, 0)).toBe(
    "M-3 -1C-3 -2.66 -1.66 -4 0 -4L0 -4C1.66 -4 3 -2.66 3 -1L3 1C3 2.66 1.66 4 0 4L0 4C-1.66 4 -3 2.66 -3 1Z",
  );
  expect(openEyePath(2, -3, 8, 5, 0.42, 0.2, 0.6)).toBe(
    "M-2 -3.5C-2 -4.05 -1.55 -4.39 -1 -4.25L5 -2.75C5.55 -2.61 6 -2.05 6 -1.5L6 -1.5C6 -0.95 5.55 -0.5 5 -0.5L-1 -0.5C-1.55 -0.5 -2 -0.95 -2 -1.5Z",
  );
  expect(openEyePath(-4, 2, 3, 7, 1, 0.8, 0.1)).toBe(
    "M-5.5 4.8C-5.5 4.41 -5.19 3.59 -4.8 2.96L-3.2 0.34C-2.81 -0.29 -2.5 -0.49 -2.5 -0.1L-2.5 4.8C-2.5 5.19 -2.81 5.5 -3.2 5.5L-4.8 5.5C-5.19 5.5 -5.5 5.19 -5.5 4.8Z",
  );
});
