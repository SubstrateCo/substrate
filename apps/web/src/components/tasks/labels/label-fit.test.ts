import { fittingLabels } from "./label-fit";
import { expect, test } from "bun:test";

test("labels use the actual container and chip widths, reserving overflow space only when needed", () => {
  expect(fittingLabels([60, 90, 70], 228, 4, 64)).toBe(3);
  expect(fittingLabels([60, 90, 70], 225, 4, 64)).toBe(2);
  expect(fittingLabels([60, 90, 70], 150, 4, 64)).toBe(1);
  expect(fittingLabels([160, 20], 140, 4, 64)).toBe(0);
  expect(fittingLabels([60, 90, 70], 300, 4, 64)).toBe(3);
  expect(fittingLabels([], 0, 4, 64)).toBe(0);
});
