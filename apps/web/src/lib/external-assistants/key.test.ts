import { shownKeyStart } from "./key";
import { expect, test } from "bun:test";

test("the key start reads as the beginning of the key the owner copied", () => {
  expect(shownKeyStart("PAgvRjdK")).toBe("sbx_PAgvRjdK…");
});
