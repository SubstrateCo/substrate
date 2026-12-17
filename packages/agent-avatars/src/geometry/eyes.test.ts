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
