import { compareSidebarOrder, placeInSidebarOrder, type SidebarOrdered } from "./order.ts";
import { expect, test } from "bun:test";

/** The section order after applying the new keys. */
function apply(rows: SidebarOrdered[], keys: Map<string, string>) {
  return rows
    .map((row) => ({ ...row, sidebarSortKey: keys.get(row.id) ?? row.sidebarSortKey }))
    .sort(compareSidebarOrder)
    .map((row) => row.id);
}

const keyed = (...ids: string[]) => {
  const keys = ["a0", "a1", "a2", "a3", "a4"];
  return ids.map((id, index) => ({ id, sidebarSortKey: keys[index]! }));
};

test("a move in a keyed section writes only the moved conversation", () => {
  const rows = keyed("a", "b", "c", "d");
  for (const [after, order] of [
    [null, ["d", "a", "b", "c"]],
    ["a", ["a", "d", "b", "c"]],
    ["b", ["a", "b", "d", "c"]],
  ] as const) {
    const keys = placeInSidebarOrder(rows, "d", after)!;
    expect([...keys.keys()]).toEqual(["d"]);
    expect(apply(rows, keys)).toEqual([...order]);
  }
  expect(apply(rows, placeInSidebarOrder(rows, "a", "d")!)).toEqual(["b", "c", "d", "a"]);
});

test("unkeyed conversations above the new place get keys, and those below stay unkeyed", () => {
  const rows = [
    ...keyed("a"),
    { id: "x", sidebarSortKey: null },
    { id: "y", sidebarSortKey: null },
    { id: "z", sidebarSortKey: null },
  ];
  const keys = placeInSidebarOrder(rows, "a", "y")!;
  expect([...keys.keys()].sort()).toEqual(["a", "x", "y"]);
  expect(apply(rows, keys)).toEqual(["x", "y", "a", "z"]);
  const fresh = ["p", "q", "r"].map((id) => ({ id, sidebarSortKey: null }));
  const first = placeInSidebarOrder(fresh, "r", null)!;
  expect([...first.keys()]).toEqual(["r"]);
  expect(apply(fresh, first)).toEqual(["r", "p", "q"]);
});

test("equal keys from two moves at the same time give the whole section new keys", () => {
  const rows = [
    { id: "a", sidebarSortKey: "a0" },
    { id: "b", sidebarSortKey: "a0V" },
    { id: "c", sidebarSortKey: "a0V" },
    { id: "d", sidebarSortKey: "a1" },
  ];
  const keys = placeInSidebarOrder(rows, "d", "b")!;
  expect(keys.size).toBe(4);
  expect(apply(rows, keys)).toEqual(["a", "b", "d", "c"]);
});

test("a place after a conversation that left the section is refused", () => {
  expect(placeInSidebarOrder(keyed("a", "b"), "a", "gone")).toBeUndefined();
});

test.each([
  ["a", "a1"],
  ["a", "b"],
  ["a1", "a2"],
  ["b", "cZ"],
])("a move fits between close or shared-prefix keys %s and %s", (lower, upper) => {
  const rows = [
    { id: "lower", sidebarSortKey: lower! },
    { id: "upper", sidebarSortKey: upper! },
    { id: "moved", sidebarSortKey: null },
  ];
  const keys = placeInSidebarOrder(rows, "moved", "lower")!;
  expect([...keys.keys()]).toEqual(["moved"]);
  expect(apply(rows, keys)).toEqual(["lower", "moved", "upper"]);
});

test("repeated generated sidebar moves preserve every conversation and the requested order", () => {
  let rows: SidebarOrdered[] = Array.from({ length: 12 }, (_, index) => ({
    id: `conversation-${index}`,
    sidebarSortKey: null,
  }));
  let seed = 42;
  const pick = (length: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % length;
  };
  for (let move = 0; move < 500; move++) {
    const moved = rows[pick(rows.length)]!;
    const rest = rows.filter(({ id }) => id !== moved.id);
    const at = pick(rest.length + 1);
    const after = at ? rest[at - 1]!.id : null;
    const keys = placeInSidebarOrder(rows, moved.id, after)!;
    const expected = rest.map(({ id }) => id);
    expected.splice(at, 0, moved.id);
    rows = rows
      .map((row) => ({ ...row, sidebarSortKey: keys.get(row.id) ?? row.sidebarSortKey }))
      .sort(compareSidebarOrder);
    expect(rows.map(({ id }) => id)).toEqual(expected);
  }
});
