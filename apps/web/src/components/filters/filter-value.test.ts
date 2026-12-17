import {
  canAddFilter,
  clearFilterValue,
  hasClearableFilters,
  isOptionChecked,
  orderOptions,
  withClause,
} from "./filter-value";
import type { FilterField, FilterValue } from "./types";
import { expect, test } from "bun:test";
import { CalendarDays, UserRound } from "lucide-react";

type FieldId = "assignee" | "period";

const assignee: FilterField<FieldId> = {
  id: "assignee",
  label: "Assignee",
  icon: UserRound,
  kind: "option",
  multiple: true,
  pluralLabel: "people",
  options: [
    { value: "none", label: "Unassigned" },
    { value: "a", label: "Ada" },
    { value: "b", label: "Ben" },
  ],
};
const period: FilterField<FieldId> = {
  id: "period",
  label: "Period",
  icon: CalendarDays,
  kind: "option",
  required: true,
  options: [{ value: "7d", label: "Last 7 days" }],
};
const fields = [assignee, period];

test("clearing removes optional filters and keeps required ones", () => {
  const value: FilterValue<FieldId> = {
    assignee: { operator: "is", values: ["a"] },
    period: { operator: "is", values: ["7d"] },
  };
  expect(hasClearableFilters(fields, value)).toBe(true);
  const cleared = clearFilterValue(fields, value);
  expect(cleared).toEqual({ period: { operator: "is", values: ["7d"] } });
  expect(hasClearableFilters(fields, cleared)).toBe(false);
});

test("a filter can be added only while a field has no pill", () => {
  const periodOnly: FilterValue<FieldId> = {
    period: { operator: "is", values: ["7d"] },
  };
  expect(canAddFilter(fields, periodOnly)).toBe(true);
  expect(canAddFilter([period], periodOnly)).toBe(false);
});

test("a clause with no values removes the field", () => {
  const value = withClause({}, "assignee", { operator: "is", values: ["a"] });
  expect(withClause(value, "assignee", { operator: "is", values: [] })).toEqual({});
});

test("a field that ticks unchosen options ticks the options left out", () => {
  const kept = { ...assignee, checks: "unchosen" as const };
  expect(isOptionChecked(assignee, ["a"], "a")).toBe(true);
  expect(isOptionChecked(assignee, ["a"], "b")).toBe(false);
  expect(isOptionChecked(kept, ["a"], "a")).toBe(false);
  expect(isOptionChecked(kept, ["a"], "b")).toBe(true);
});

test("options chosen when the menu opened lead, and groups stay together", () => {
  const options = [
    { value: "a", label: "Ada", group: "People" },
    { value: "b", label: "Ben", group: "People" },
    { value: "c", label: "Cal", group: "People" },
    { value: "x", label: "Bot", group: "Agents" },
  ];
  expect(orderOptions(options, ["c", "x", "a"]).map((option) => option.value)).toEqual([
    "c",
    "a",
    "b",
    "x",
  ]);
});
