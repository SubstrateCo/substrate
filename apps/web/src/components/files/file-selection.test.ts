import { selectFile } from "./file-selection";
import { expect, test } from "bun:test";

test("shift selection follows displayed order and can shrink across its anchor", () => {
  const order = ["z", "b", "a", "c"];
  const first = selectFile({ ids: new Set() }, order, "a", false);
  const up = selectFile(first, order, "z", true);
  expect([...up.ids]).toEqual(["z", "b", "a"]);
  expect([...selectFile(up, order, "c", true).ids]).toEqual(["a", "c"]);
});

test("toggling off the last item clears the anchor for the next shift click", () => {
  const order = ["a", "b"];
  const first = selectFile({ ids: new Set() }, order, "a", false);
  const cleared = selectFile(first, order, "a", false);
  expect([...selectFile(cleared, order, "b", true).ids]).toEqual(["b"]);
});
