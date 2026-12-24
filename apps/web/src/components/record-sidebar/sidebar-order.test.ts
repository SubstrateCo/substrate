import { moveSidebarGroup, sidebarDropAfter } from "./sidebar-order";
import { expect, test } from "bun:test";

test("dropping on a row resolves both edges without counting the dragged item", () => {
  const ids = ["a", "b", "c", "d"];
  expect(sidebarDropAfter(ids, "a", { itemId: "c", edge: "before" })).toBe("b");
  expect(sidebarDropAfter(ids, "a", { itemId: "c", edge: "after" })).toBe("c");
  expect(sidebarDropAfter(ids, "d", { itemId: "a", edge: "before" })).toBeNull();
});

test("cross-group drops use the destination order and skip no-op or stale row targets", () => {
  expect(sidebarDropAfter(["b", "c"], "a", { itemId: "b", edge: "before" })).toBeNull();
  expect(sidebarDropAfter(["a", "b", "c"], "b", { itemId: "a", edge: "after" })).toBeUndefined();
  expect(sidebarDropAfter(["a", "b"], "a", { itemId: "a", edge: "after" })).toBeUndefined();
  expect(sidebarDropAfter(["a", "b"], "a", { itemId: "missing", edge: "after" })).toBeUndefined();
});

test("moving groups keeps all other groups in order and allows placing last above Ungrouped", () => {
  expect(moveSidebarGroup(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
  expect(moveSidebarGroup(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
  expect(moveSidebarGroup(["a", "b"], "a", "a")).toEqual(["a", "b"]);
  expect(moveSidebarGroup(["a", "b"], "a", "missing")).toEqual(["a", "b"]);
});
