import type { ObjectFieldDefinition } from "@substrate/contracts/objects/fields";

import { extensionDefinition } from "../../../core/objects/extensions/definition";
import { objectCandidate } from "../../objects/events/normalize";
import { taskObject } from "../../tasks/object";
import {
  bindingInput,
  matchesObjectChange,
  validCondition,
  variantWatchId,
  type FieldWatch,
  type VariantWatch,
} from "./object-conditions";
import {
  compatibleBinding,
  matchesDefinedChange,
  normalizeWorkflowCondition,
  workflowDefinition,
} from "./object-definitions";
import { expect, test } from "bun:test";

const stage: FieldWatch = { id: crypto.randomUUID(), type: "select" };
const condition = { fieldId: stage.id, operator: "equals", value: "review-id" } as const;
const definitionFor = (columns: ObjectFieldDefinition[]) =>
  workflowDefinition(
    extensionDefinition("org", {
      objectKey: "company",
      revision: 8,
      writeRevision: 0,
      retiredFieldIds: [],
      organizationId: "org",
      fields: columns.map((definition) => ({ owner: "workspace", definition })),
    }),
  );

test("current equality requires explicit variant consent and preserves scalar validation", () => {
  const variant: VariantWatch = {
    id: variantWatchId,
    type: "variant",
    scopeId: crypto.randomUUID(),
    variantId: crypto.randomUUID(),
    expectedRevision: 1,
  };
  const condition = { fieldId: "title", operator: "current_equals", value: "Review" } as const;
  const input = {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
    conditions: [condition],
  };
  expect(bindingInput.safeParse(input).success).toBe(false);
  expect(
    bindingInput.safeParse({
      ...input,
      variant: {
        scopeId: variant.scopeId,
        variantId: variant.variantId,
        expectedRevision: 1,
      },
    }).success,
  ).toBe(true);
  const definition = workflowDefinition(taskObject("org"));
  expect(compatibleBinding([{ id: "title", type: "text" }], [condition], definition)).toBe(false);
  expect(compatibleBinding([{ id: "title", type: "text" }, variant], [condition], definition)).toBe(
    true,
  );
  expect(
    compatibleBinding(
      [{ id: "title", type: "text" }, variant],
      [{ ...condition, value: 42 }],
      definition,
    ),
  ).toBe(false);
});

test("a stable field and option ID matches a transition, not another field or an empty diff", () => {
  expect(
    matchesObjectChange(
      [stage],
      [condition],
      { [stage.id]: "draft-id" },
      { [stage.id]: "review-id" },
    ),
  ).toBe(true);
  expect(
    matchesObjectChange([stage], [condition], { due: "2026-01-01" }, { due: "2026-02-01" }),
  ).toBe(false);
  expect(
    matchesObjectChange(
      [stage],
      [condition],
      { [stage.id]: "review-id" },
      { [stage.id]: "review-id" },
    ),
  ).toBe(false);
  expect(
    matchesObjectChange([stage], [condition], { [stage.id]: "draft-id" }, { [stage.id]: "Review" }),
  ).toBe(false);
});

test("clears are null; predicates never substitute current values for absent audit fields", () => {
  expect(
    matchesObjectChange([stage], [{ ...condition, value: null }], { [stage.id]: "draft-id" }, {}),
  ).toBe(true);
  expect(
    matchesObjectChange(
      [stage, { id: "due", type: "date" }],
      [condition],
      { due: "2026-01-01" },
      { due: "2026-02-01" },
    ),
  ).toBe(false);
});

test("typed conditions reject coercion and ordering on text", () => {
  expect(
    validCondition(
      { id: "amount", type: "number" },
      { fieldId: "amount", operator: "equals", value: "42" },
    ),
  ).toBe(false);
  expect(validCondition(stage, { fieldId: stage.id, operator: "gt", value: 1 })).toBe(false);
  expect(
    validCondition(
      { id: "due", type: "date" },
      { fieldId: "due", operator: "equals", value: "not a date" },
    ),
  ).toBe(false);
  expect(
    matchesObjectChange(
      [{ id: "amount", type: "number" }],
      [{ fieldId: "amount", operator: "gte", value: 42 }],
      { amount: 41 },
      { amount: 42 },
    ),
  ).toBe(true);
});

test("extension references are ineligible even for change-only subscriptions", () => {
  const id = crypto.randomUUID();
  const definition = definitionFor([
    { id, type: "record", types: ["company"], name: "Related", multiple: true },
  ]);
  expect(compatibleBinding([{ id, type: "record", multiple: true }], [], definition)).toBe(false);
});

test("reference watches detect ID changes without evaluating unread target values", () => {
  const field: FieldWatch = { id: "company-link", type: "record", multiple: false };
  expect(
    matchesObjectChange(
      [field],
      [],
      { [field.id]: ["old-target"] },
      { [field.id]: ["new-target"] },
    ),
  ).toBe(true);
  expect(
    validCondition(field, { fieldId: field.id, operator: "equals", value: "new-target" }),
  ).toBe(false);
  expect(
    compatibleBinding(
      [field],
      [],
      definitionFor([
        {
          id: field.id,
          name: "Company",
          type: "record",
          types: ["company"],
          multiple: true,
        },
      ]),
    ),
  ).toBe(false);
});

test("a native audit retains the original activity and union of changed field keys", () => {
  const event = {
    id: "activity-id",
    entityId: "company-id",
    entityType: "company" as const,
    action: "updated" as const,
    relatedEntityId: null,
    schemaRevision: 7,
    accessEntityId: "company-id",
    responsibleActorEntityId: null,
    changedFields: [],
    changes: { before: { cleared: 2, stage: "draft" }, after: { stage: "review" } },
  };
  expect(objectCandidate(event)).toMatchObject({
    activityId: "activity-id",
    definitionId: "company",
    entityId: "company-id",
    entityType: "company",
    schemaRevision: 7,
    changedFieldIds: ["cleared", "stage"],
  });
  expect(objectCandidate({ ...event, changes: { before: {}, after: {} } })).toBeNull();
});

test("renaming a field preserves watches; retyping and removing a watched option invalidate them", () => {
  const column: ObjectFieldDefinition = {
    id: stage.id,
    name: "Status",
    type: "select" as const,
    options: [
      { id: "draft-id", name: "Draft" },
      { id: "review-id", name: "Ready" },
    ],
  };
  const definition = definitionFor([column]);
  expect(compatibleBinding([stage], [condition], definition)).toBe(true);
  expect(
    compatibleBinding(
      [stage],
      [condition],
      definitionFor([
        {
          id: stage.id,
          name: "Status",
          type: "text",
          multiline: false,
        },
      ]),
    ),
  ).toBe(false);
  expect(compatibleBinding([stage], [condition], definitionFor([{ ...column, options: [] }]))).toBe(
    false,
  );
});

test("shared codecs normalize typed conditions and audit values; filter-denied fields cannot be bound", () => {
  const when = crypto.randomUUID();
  const definition = definitionFor([{ id: when, name: "When", type: "datetime" }]);
  const condition = normalizeWorkflowCondition(definition, {
    fieldId: when,
    operator: "equals",
    value: "2026-12-20T14:00:00+02:00",
  });
  expect(condition.value).toBe("2026-12-20T12:00:00.000Z");
  expect(
    matchesDefinedChange(
      definition,
      definition.fields,
      [condition],
      { [when]: "2026-12-19T12:00:00.000Z" },
      { [when]: "2026-12-20T14:00:00+02:00" },
    ),
  ).toBe(true);
  const readOnly = workflowDefinition({
    ...definition.object,
    fields: { [when]: { ...definition.object.fields[when]!, operations: ["read"] } },
  });
  expect(compatibleBinding(readOnly.fields, [condition], readOnly)).toBe(false);
});
