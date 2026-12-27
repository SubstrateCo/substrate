import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";
import { filterCurrentValues } from "./current-values";
import { expect, test } from "bun:test";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  RepositoryContext.forRead(f.db, { organizationId, actorEntityId });
const writer = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });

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
