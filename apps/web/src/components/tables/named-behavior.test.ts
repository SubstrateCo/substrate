import type { TableColumn, TableFilter } from "@substrate/contracts/tables/input";

import {
  actionValues,
  fromNamedRuleFilters,
  namedRuleFields,
  replaceNamed,
  toNamedRuleFilters,
} from "./named-behavior";
import { expect, test } from "bun:test";

const number: TableColumn = {
  id: crypto.randomUUID(),
  name: "Amount",
  type: "number",
  format: "number",
  decimals: 2,
};

test("action drafts convert number input but keep unchecked and empty text assignments", () => {
  const checkbox: TableColumn = { id: crypto.randomUUID(), name: "Ready", type: "checkbox" };
  const text: TableColumn = {
    id: crypto.randomUUID(),
    name: "Note",
    type: "text",
    multiline: false,
  };
  const draft = { [number.id]: "12.5", [checkbox.id]: false, [text.id]: "" };
  expect(actionValues([number, checkbox, text], draft)).toEqual({
    [number.id]: 12.5,
    [checkbox.id]: false,
    [text.id]: "",
  });
  expect(draft[number.id]).toBe("12.5");
});

test("empty numeric drafts cannot silently become a zero-valued action", () => {
  for (const value of ["", "  "]) {
    expect(() => actionValues([number], { [number.id]: value })).toThrow(
      "Enter a number for Amount.",
    );
  }
});

test("actions cannot retain a deleted or retired column assignment", () => {
  expect(() => actionValues([], { [number.id]: 1 })).toThrow("Choose an editable column.");
  expect(() => actionValues([{ ...number, retired: true }], { [number.id]: 1 })).toThrow(
    "Choose an editable column.",
  );
  expect(() => actionValues([number], {})).toThrow("Choose at least one column to change.");
});

test("editing a named definition preserves its ID, list order and unrelated definitions", () => {
  const first = { id: "first", name: "First" };
  const second = { id: "second", name: "Second" };
  const saved = { id: "first", name: "Renamed" };
  expect(replaceNamed([first, second], saved)).toEqual([saved, second]);
  expect(replaceNamed([second], saved)).toEqual([second, saved]);
});

test("named reference rules offer only empty and non-empty conditions and keep no IDs", () => {
  const actor: TableColumn = {
    id: crypto.randomUUID(),
    name: "Owner",
    type: "actor",
    multiple: false,
  };
  const record: TableColumn = {
    id: crypto.randomUUID(),
    name: "Project",
    type: "record",
    types: ["project"],
    multiple: false,
  };
  const columns = [actor, record];
  const fields = namedRuleFields(columns);
  expect(fields.map((field) => field.id)).toEqual([actor.id, record.id]);
  for (const field of fields) {
    if (field.kind !== "option") throw new Error("Expected a presence picker");
    expect(field.options.map((option) => option.value)).toEqual(["is_empty", "is_not_empty"]);
  }
  const saved = [
    { fieldId: actor.id, operator: "is_empty" as const },
    { fieldId: record.id, operator: "is_not_empty" as const },
  ];
  const draft = fromNamedRuleFilters(columns, saved);
  expect(draft.additional).toEqual([]);
  expect(toNamedRuleFilters(columns, draft.value, draft.additional)).toEqual(saved);
  expect(() =>
    toNamedRuleFilters(columns, {}, [
      { fieldId: actor.id, operator: "any_of", value: [crypto.randomUUID()] },
    ]),
  ).toThrow("Rules can only check whether people or record cells are empty.");
  for (const column of columns) {
    expect(() => actionValues(columns, { [column.id]: [] })).toThrow(
      "Actions cannot set people or record cells.",
    );
  }
});

test("named rules keep advanced conditions while editing reference presence and regular filters", () => {
  const actor: TableColumn = {
    id: "owner",
    name: "Owner",
    type: "actor",
    multiple: false,
  };
  const columns = [number, actor];
  const advanced: TableFilter = { fieldId: number.id, operator: "gte", value: 10 };
  const presence: TableFilter = { fieldId: actor.id, operator: "is_not_empty" };
  const draft = fromNamedRuleFilters(columns, [presence, advanced]);
  expect(draft).toEqual({
    value: { [actor.id]: { operator: "is", values: ["is_not_empty"] } },
    additional: [advanced],
  });
  expect(
    toNamedRuleFilters(
      columns,
      { ...draft.value, [number.id]: { operator: "less than", values: ["20"] } },
      draft.additional,
    ),
  ).toEqual([{ fieldId: number.id, operator: "lt", value: 20 }, presence, advanced]);
});

test("named rules reject reference values from both edited and advanced conditions", () => {
  const actor: TableColumn = {
    id: "owner",
    name: "Owner",
    type: "actor",
    multiple: false,
  };
  const error = "Rules can only check whether people or record cells are empty.";
  expect(() =>
    toNamedRuleFilters([actor], { owner: { operator: "is", values: ["person"] } }, []),
  ).toThrow(error);
  for (const filter of [
    { fieldId: actor.id, operator: "is_empty", value: "person" },
    { fieldId: actor.id, operator: "eq" },
  ] satisfies TableFilter[]) {
    expect(() => toNamedRuleFilters([actor], {}, [filter])).toThrow(error);
  }
});
