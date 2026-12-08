import { externalKeyPattern } from "@substrate/contracts/external-assistants";

import { shownKeyStart } from "./key";
import { expect, test } from "bun:test";

test("the key start reads as the beginning of the key the owner copied", () => {
  const key = `sbx_PAgvRjdK${"A".repeat(56)}`;
  expect(externalKeyPattern.test(key)).toBe(true);
  const shown = shownKeyStart("PAgvRjdK");
  expect(key.startsWith(shown.slice(0, -1))).toBe(true);
  expect(shown.endsWith("…")).toBe(true);
});
