import {
  columnDefinition,
  createTable,
  mutateRows,
  updateTable,
} from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { entityActivity, organizationApps } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { tablesRepository } from "../../tables/repository";
import { subscriptionEventBodies } from "./events/delivery";
import { bindObjectFields } from "./object-bindings";
import { agentObjectBindings } from "./object-bindings.schema";
import { objectDefinition } from "./object-definitions";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ready = () => new Date(Date.now() + 70_000);
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });

async function fixture(scope: "record" | "container" | "type" = "container", owner = f.alice) {
  const x = await subscriptionFixture(f);
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const stage = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Stage",
    type: "text",
  });
  const repo = tablesRepository(context(owner));
  const table = await repo.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Renewals", columns: [stage] }),
  );
  if (owner !== f.alice)
    await f.forActor(owner).permissions.grant({
      entityId: table.entityId,
      actorEntityId: f.alice,
      level: "view",
    });
  const subscription = await x.subscribe({
    scope,
    ...(scope === "type" ? { recordTypes: ["table_row" as const] } : { recordId: table.entityId }),
    groups: ["content"],
    instructions: "Review this renewal.",
  });
  const binding = await bindObjectFields(context(), subscription.id, {
    definitionId: table.entityId,
    expectedRevision: 0,
    fields: [{ id: stage.id, type: "text" }],
    conditions: [{ fieldId: stage.id, operator: "equals", value: "Review" }],
  });
  const create = (tableId = table.entityId, value = "Draft") =>
    repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId,
        expectedSchemaVersion: 1,
        mutations: [{ action: "create", values: { [stage.id]: value } }],
      }),
    );
  const { rows } = await create();
  const row = rows[0]!;
  const edit = (value: string, expectedVersion = 1, expectedSchemaVersion = 1) =>
    repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion,
        mutations: [
          { action: "update", rowId: row.entityId, expectedVersion, set: { [stage.id]: value } },
        ],
      }),
    );
  const bindingRow = async () =>
    (
      await f.db
        .select()
        .from(agentObjectBindings)
        .where(eq(agentObjectBindings.subscriptionId, subscription.id))
    )[0]!;
  return { ...x, repo, table, stage, row, subscription, binding, create, edit, bindingRow };
}

test.each(["record", "container", "type"] as const)(
  "a %s table field watch admits the canonical row audit and exposes no cell values",
  async (scope) => {
    const x = await fixture(scope);
    await x.edit("Review");
    const [audit] = await f.db
      .select()
      .from(entityActivity)
      .where(
        and(
          eq(entityActivity.entityId, x.table.entityId),
          eq(entityActivity.action, "row_updated"),
        ),
      );
    const items = await x.items();
    expect(items.map((item) => item.sourceRef)).toEqual([
      expect.objectContaining({
        subscriptionId: x.subscription.id,
        revision: x.binding.subscriptionRevision,
        activityIds: [audit!.id],
      }),
    ]);
    const body = (await subscriptionEventBodies(f.db, items)).get(items[0]!.id)!;
    expect(body).toContain(x.row.entityId);
    expect(body).not.toContain('"Review"');
    expect(await x.claim({}, ready())).toHaveLength(1);
  },
);

test("a bound type watch cannot match another table with the same field ID", async () => {
  const x = await fixture("type");
  const other = await x.repo.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Orders", columns: [x.stage] }),
  );
  await x.create(other.entityId, "Review");
  expect(await x.items()).toEqual([]);
  await x.edit("Review");
  expect(await x.items()).toHaveLength(1);
});

test("safe field renames preserve consent and no-op writes do not match", async () => {
  const x = await fixture();
  await x.edit("Draft");
  expect(await x.items()).toEqual([]);
  await x.repo.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId: x.table.entityId,
      expectedSchemaVersion: 1,
      columns: [{ ...x.stage, name: "Status" }],
    }),
  );
  const current = await x.repo.getRow(x.table.entityId, x.row.entityId);
  await x.edit("Review", current.version, 2);
  expect(await x.items()).toHaveLength(1);
  expect((await x.bindingRow()).disabledReason).toBeNull();
});

test("retiring a watched field retires consent before another row edit", async () => {
  const x = await fixture();
  await x.repo.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId: x.table.entityId,
      expectedSchemaVersion: 1,
      primaryColumnId: null,
      columns: [{ ...x.stage, retired: true }],
    }),
  );
  expect((await x.bindingRow()).disabledReason).toBe("incompatible_definition");
  expect(await x.items()).toEqual([]);
});

test("source revocation blocks queued table work and redacts delivery", async () => {
  const x = await fixture("container", f.bob);
  await x.edit("Review");
  const items = await x.items();
  expect(items).toHaveLength(1);
  await f.forActor(f.bob).permissions.revoke({
    entityId: x.table.entityId,
    actorEntityId: f.alice,
  });
  expect(await x.claim({}, ready())).toEqual([]);
  const body = (await subscriptionEventBodies(f.db, items)).get(items[0]!.id)!;
  expect(body).toContain("no longer authorized");
  expect(body).not.toContain(x.row.entityId);
});

test("definition reads neither change consent nor reveal private or foreign tables", async () => {
  const x = await fixture();
  const before = await x.bindingRow();
  expect((await objectDefinition(context(), x.table.entityId))?.fields).toContainEqual({
    id: x.stage.id,
    type: "text",
    owner: f.orgA,
  });
  expect(await x.bindingRow()).toEqual(before);
  expect(await objectDefinition(context(f.bob), x.table.entityId)).toBeNull();
  const foreign = new RepositoryContext(f.db, {
    organizationId: f.orgB,
    actorEntityId: f.outsider,
  });
  expect(await objectDefinition(foreign, x.table.entityId)).toBeNull();
});
