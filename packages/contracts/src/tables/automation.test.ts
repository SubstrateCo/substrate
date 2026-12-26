import { validateTableAutomation, type TableAction, type TableRule } from "./automation.ts";
import { columnDefinition } from "./input.ts";
import { expect, test } from "bun:test";

const field = columnDefinition.parse({ id: crypto.randomUUID(), name: "Amount", type: "number" });
const rule: TableRule = {
  id: crypto.randomUUID(),
  name: "Positive",
  filters: [{ fieldId: field.id, operator: "gt", value: 0 }],
};
const action: TableAction = {
  id: crypto.randomUUID(),
  name: "Reset",
  ruleId: rule.id,
  set: { [field.id]: 0 },
};
const valid = { columns: [field], rules: [rule], actions: [action] };

test("automation rejects invalid references, duplicate identities and incompatible operands", () => {
  expect(() => validateTableAutomation(valid)).not.toThrow();
  for (const invalid of [
    { ...valid, rules: [rule, { ...rule, name: "Other" }] },
    { ...valid, rules: [rule, { ...rule, id: crypto.randomUUID() }] },
    { ...valid, actions: [action, { ...action, name: "Other" }] },
    { ...valid, actions: [{ ...action, ruleId: crypto.randomUUID() }] },
    { ...valid, actions: [{ ...action, set: {} }] },
    { ...valid, actions: [{ ...action, set: { [field.id]: "not a number" } }] },
    { ...valid, actions: [{ ...action, set: { [crypto.randomUUID()]: 1 } }] },
    { ...valid, rules: [{ ...rule, filters: [{ ...rule.filters[0]!, value: "bad" }] }] },
    {
      ...valid,
      rules: [{ ...rule, filters: [{ ...rule.filters[0]!, fieldId: crypto.randomUUID() }] }],
    },
    { ...valid, rules: [{ ...rule, filters: [...rule.filters, ...rule.filters] }] },
    { ...valid, columns: [{ ...field, retired: true }] },
  ])
    expect(() => validateTableAutomation(invalid)).toThrow();
});

test("rules reject unsupported operators and actions cannot write lookups", () => {
  const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Note", type: "text" });
  const lookup = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related",
    type: "lookup",
    referenceFieldId: crypto.randomUUID(),
    targetFieldId: "title",
  });
  expect(() =>
    validateTableAutomation({
      columns: [text],
      rules: [{ ...rule, filters: [{ fieldId: text.id, operator: "gt", value: "a" }] }],
    }),
  ).toThrow("Range filters");
  expect(() =>
    validateTableAutomation({
      columns: [lookup],
      actions: [{ ...action, ruleId: undefined, set: { [lookup.id]: "changed" } }],
    }),
  ).toThrow("read-only");
});

test("stored definitions cannot disclose actor or record IDs", () => {
  const actor = columnDefinition.parse({ id: crypto.randomUUID(), name: "Person", type: "actor" });
  const record = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related",
    type: "record",
    types: ["company"],
  });
  for (const column of [actor, record]) {
    const value = [crypto.randomUUID()];
    for (const operator of ["any_of", "none_of", "eq", "is_empty", "is_not_empty"] as const)
      expect(() =>
        validateTableAutomation({
          columns: [column],
          rules: [{ ...rule, filters: [{ fieldId: column.id, operator, value }] }],
        }),
      ).toThrow("cannot contain actor or record IDs");
    for (const operator of ["is_empty", "is_not_empty"] as const)
      expect(() =>
        validateTableAutomation({
          columns: [column],
          rules: [{ ...rule, filters: [{ fieldId: column.id, operator }] }],
        }),
      ).not.toThrow();
    expect(() =>
      validateTableAutomation({
        columns: [column],
        actions: [{ ...action, ruleId: undefined, set: { [column.id]: value } }],
      }),
    ).toThrow("cannot set actor or record cells");
  }
});
