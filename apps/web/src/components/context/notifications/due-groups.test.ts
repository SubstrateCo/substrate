import { dueGroups } from "./inbox-model";
import { expect, test } from "bun:test";

const item = (id: string, due: string | null) => ({ id, due });

test("assigned work groups by due date relative to today, in plan order", () => {
  const groups = dueGroups(
    [
      item("undated", null),
      item("later", "2026-12-11"),
      item("week-end", "2026-12-10"),
      item("tomorrow", "2026-12-04"),
      item("today", "2026-12-03"),
      item("overdue", "2026-11-30"),
    ],
    (row) => row.due,
    "2026-12-03",
  );
  expect(groups.map((group) => [group.label, group.items.map((row) => row.id)])).toEqual([
    ["Overdue", ["overdue"]],
    ["Today", ["today"]],
    ["Next 7 days", ["week-end", "tomorrow"]],
    ["Later", ["later"]],
    ["No date", ["undated"]],
  ]);
});

test("a week that crosses a month or year boundary still ends seven days out", () => {
  const groups = dueGroups(
    [item("in-week", "2027-01-03"), item("after", "2027-01-04")],
    (row) => row.due,
    "2026-12-27",
  );
  expect(groups.map((group) => [group.label, group.items.map((row) => row.id)])).toEqual([
    ["Next 7 days", ["in-week"]],
    ["Later", ["after"]],
  ]);
});
