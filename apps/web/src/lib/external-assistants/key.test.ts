import { externalKeyPattern } from "@substrate/contracts/external-assistants";

import { shownKeyStart } from "./key";
import { expect, test } from "bun:test";

test("the key start reads as the beginning of the key the owner copied", () => {
  const key = `sbx_PAgv9jd3${"A".repeat(35)}`;
  expect(externalKeyPattern.test(key)).toBe(true);
  const shown = shownKeyStart("PAgv9jd3");
  expect(key.startsWith(shown.slice(0, -1))).toBe(true);
  expect(shown.endsWith("…")).toBe(true);
});
