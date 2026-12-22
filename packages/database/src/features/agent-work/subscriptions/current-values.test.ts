import { columnDefinition, createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";
import { tablesRepository } from "../../tables/repository";
import { filterCurrentValues } from "./current-values";
import { bindingInput, variantWatchId, type VariantWatch } from "./object-conditions";
import { compatibleBinding, objectDefinition } from "./object-definitions";
import { expect, test } from "bun:test";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  RepositoryContext.forRead(f.db, { organizationId, actorEntityId });
const writer = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
const variant: VariantWatch = {
  id: variantWatchId,
  type: "variant",
  scopeId: crypto.randomUUID(),
  variantId: crypto.randomUUID(),
  expectedRevision: 1,
};

test("current equality requires explicit variant consent and preserves scalar validation", async () => {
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
  const definition = (await objectDefinition(ctx(), "task"))!;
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

test("ordinary event-time conditions perform no live reads", async () => {
  const recorded = recordQueries();
  const reader = RepositoryContext.forRead(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const hits = [{ entityId: crypto.randomUUID() }];
  expect(
    await filterCurrentValues(
      reader,
      "task",
      [{ fieldId: "title", operator: "equals", value: "Review" }],
      hits,
    ),
  ).toEqual(new Set(hits.map((hit) => hit.entityId)));
  expect(recorded.queries).toHaveLength(0);
});

test("native values use authorized readers and never match missing or inaccessible records as null", async () => {
  const task = await recordFixtures.task(writer());
  const hits = [task, { entityId: crypto.randomUUID() }];
  const conditions = [{ fieldId: "dueDate", operator: "current_equals", value: null }] as const;
  expect(await filterCurrentValues(ctx(), "task", conditions, hits)).toEqual(
    new Set([task.entityId]),
  );
  expect(await filterCurrentValues(ctx(f.bob), "task", conditions, hits)).toEqual(new Set());
  expect(await filterCurrentValues(ctx(f.outsider, f.orgB), "task", conditions, hits)).toEqual(
    new Set(),
  );
  expect(
    await filterCurrentValues(
      ctx(),
      "task",
      [{ fieldId: "title", operator: "current_equals", value: task.title }],
      hits,
    ),
  ).toEqual(new Set([task.entityId]));
});

test("extension equality reads current typed cells and distinguishes an empty cell from a missing record", async () => {
  const task = await recordFixtures.task(writer());
  const fieldId = crypto.randomUUID();
  await provisionExtensionFields(writer(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id: fieldId, name: "Score", type: "number" })],
  });
  const hits = [task, { entityId: crypto.randomUUID() }];
  expect(
    await filterCurrentValues(
      ctx(),
      "task",
      [{ fieldId, operator: "current_equals", value: null }],
      hits,
    ),
  ).toEqual(new Set([task.entityId]));
  await patchObjectExtensions(writer(), {
    objectKey: "task",
    entityId: task.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [fieldId]: 42 },
  });
  expect(
    await filterCurrentValues(
      ctx(),
      "task",
      [{ fieldId, operator: "current_equals", value: 42 }],
      hits,
    ),
  ).toEqual(new Set([task.entityId]));
  expect(
    await filterCurrentValues(
      ctx(f.bob),
      "task",
      [{ fieldId, operator: "current_equals", value: null }],
      hits,
    ),
  ).toEqual(new Set());
});

test("task equality uses the native reader and deduplicates repeated subjects", async () => {
  const task = await recordFixtures.task(writer());
  const recorded = recordQueries();
  const reader = RepositoryContext.forRead(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const conditions = [{ fieldId: "title", operator: "current_equals", value: task.title }] as const;
  expect(await filterCurrentValues(reader, "task", conditions, [task])).toEqual(
    new Set([task.entityId]),
  );
  const single = recorded.queries.length;
  recorded.queries.length = 0;
  expect(
    await filterCurrentValues(
      reader,
      "task",
      conditions,
      Array.from({ length: 50 }, () => task),
    ),
  ).toEqual(new Set([task.entityId]));
  expect(recorded.queries).toHaveLength(single);
  expect(
    await filterCurrentValues(
      reader,
      "task",
      [{ fieldId: "title", operator: "current_equals", value: "Different" }],
      [task],
    ),
  ).toEqual(new Set());
});

test("table equality reads the exact table and normalizes datetime codecs", async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const fieldId = crypto.randomUUID();
  const repo = tablesRepository(writer());
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Review",
      columns: [{ id: fieldId, name: "When", type: "datetime" }],
    }),
  );
  const { rows } = await repo.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [
        { action: "create", values: { [fieldId]: "2026-12-20T14:00:00+02:00" } },
        { action: "create" },
      ],
    }),
  );
  const hits = [...rows, { entityId: crypto.randomUUID() }];
  expect(
    await filterCurrentValues(
      ctx(),
      table.entityId,
      [{ fieldId, operator: "current_equals", value: "2026-12-20T12:00:00Z" }],
      hits,
    ),
  ).toEqual(new Set([rows[0]!.entityId]));
  expect(
    await filterCurrentValues(
      ctx(),
      table.entityId,
      [{ fieldId, operator: "current_equals", value: null }],
      hits,
    ),
  ).toEqual(new Set([rows[1]!.entityId]));
  expect(
    await filterCurrentValues(
      ctx(f.bob),
      table.entityId,
      [{ fieldId, operator: "current_equals", value: null }],
      hits,
    ),
  ).toEqual(new Set());
});
