import { createTable, mutateRows, shareTable } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { containerGrants } from "../../core/permissions/repository";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { ensureDiscussion } from "../messaging/discussions";
import { tablesRepository } from "./repository";
import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, db = f.db) =>
  new RepositoryContext(db, { organizationId: f.orgA, actorEntityId });
const repo = () => tablesRepository(context());
const input = (
  tableId: string,
  actorEntityId: string,
  level: "view" | "comment" | "edit" | "owner" | null,
) => shareTable.parse({ requestId: crypto.randomUUID(), tableId, actorEntityId, level });
const grants = (tableId: string) => containerGrants(f.db, f.orgA, tableId);
const events = (tableId: string) =>
  f.db.select().from(entityActivity).where(eq(entityActivity.entityId, tableId));

beforeEach(async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
});

test("table sharing records one grant change without reloading access, metadata or columns", async () => {
  const table = await repo().create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Shared tracker",
      columns: Array.from({ length: 20 }, (_, i) => ({
        id: crypto.randomUUID(),
        name: `Long column ${i} ${"detail ".repeat(10)}`,
        type: "text",
      })),
    }),
  );
  const before = await grants(table.entityId);
  const change = input(table.entityId, f.bob, "edit");
  const recorded = recordQueries();
  const measured = tablesRepository(context(f.alice, recorded.db));
  const work = await measureDatabaseWork(() => measured.share(change));
  expect(work.result).toEqual({ tableId: table.entityId });
  expect(await grants(table.entityId)).toContainEqual({
    actorEntityId: f.bob,
    level: "edit",
    isLastActiveOwner: false,
  });
  const shared = (await events(table.entityId)).filter((event) => event.action === "shared");
  expect(shared).toHaveLength(1);
  expect(shared[0]).toMatchObject({
    action: "shared",
    changes: { before: { level: null }, after: { level: "edit" } },
  });
  const selects = recorded.queries.filter((query) => /^\s*select/i.test(query));
  const accessReads = selects.filter((query) => query.includes('"access_container"'));
  const metadataReads = selects.filter((query) => query.includes('from "data_tables"'));
  const columnReads = selects.filter((query) => query.includes('from "table_columns"'));
  console.log("TABLE_SHARING_WORK", {
    statements: work.statements,
    selects: selects.length,
    accessReads: accessReads.length,
    metadataReads: metadataReads.length,
    columnReads: columnReads.length,
  });
  // The recipient-checked Inbox insert adds one write; access and metadata reads stay bounded.
  expect(work.statements).toBeLessThanOrEqual(12);
  expect(selects.length).toBeLessThanOrEqual(4);
  expect(accessReads).toHaveLength(1);
  expect(metadataReads).toHaveLength(0);
  expect(columnReads).toHaveLength(0);
  expect(await measured.share(change)).toEqual(work.result);
  expect((await events(table.entityId)).filter((event) => event.action === "shared")).toHaveLength(
    1,
  );
  expect(await rejection(measured.share({ ...change, level: "view" }))).toBeInstanceOf(
    ConflictError,
  );
  const remove = input(table.entityId, f.bob, null);
  expect(await measured.share(remove)).toEqual(work.result);
  expect(await grants(table.entityId)).toEqual(before);
  expect((await events(table.entityId)).find((event) => event.action === "unshared")).toMatchObject(
    {
      action: "unshared",
      changes: { before: { level: "edit" }, after: { level: null } },
    },
  );
});

test("a table commenter can discuss a row without editing it and loses posting on downgrade", async () => {
  const column = crypto.randomUUID();
  const { entityId: tableId } = await repo().create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Review",
      columns: [{ id: column, name: "Title", type: "text" }],
    }),
  );
  const create = () =>
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: { [column]: "Draft" } }],
    });
  const { rows } = await repo().mutate(create());
  const thread = await ensureDiscussion(context(), rows[0]!.entityId);
  await repo().share(input(tableId, f.bob, "comment"));
  const bob = f.messaging("bob");
  const message = await bob.sendMessage(thread, "Ready for review");
  expect(await rejection(tablesRepository(context(f.bob)).mutate(create()))).toBeInstanceOf(
    AccessDeniedError,
  );
  await repo().share(input(tableId, f.bob, "view"));
  expect(await rejection(bob.sendMessage(thread, "Another comment"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await bob.listMessages(thread)).map((item) => item.id)).toEqual([message.id]);
});

test("archiving blocks new grants and revocations but preserves a completed share receipt", async () => {
  const table = await repo().create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Archive", columns: [] }),
  );
  const change = input(table.entityId, f.bob, "edit");
  await repo().share(change);
  await f.forActor(f.alice).tables.archive(table.entityId, true);
  const before = await grants(table.entityId);
  expect(await repo().share(change)).toEqual({ tableId: table.entityId });
  for (const level of ["owner", null] as const)
    expect(await rejection(repo().share(input(table.entityId, f.bob, level)))).toBeInstanceOf(
      ValidationError,
    );
  expect(await grants(table.entityId)).toEqual(before);
  expect((await events(table.entityId)).filter((event) => event.action === "shared")).toHaveLength(
    1,
  );
});

test("table sharing keeps owner, last-owner and target checks before changing grants", async () => {
  const table = await repo().create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Protected" }),
  );
  const before = await grants(table.entityId);
  const downgrade = await rejection(repo().share(input(table.entityId, f.alice, "view")));
  expect(downgrade).toBeInstanceOf(ValidationError);
  expect(downgrade.message).toBe("Cannot remove or downgrade the last owner.");
  expect(await rejection(repo().share(input(table.entityId, f.alice, null)))).toMatchObject({
    message: "Cannot remove or downgrade the last owner.",
  });
  const agent = await ownedAgent(f);
  const unavailable = await rejection(repo().share(input(table.entityId, agent.actorId, "view")));
  expect(unavailable).toBeInstanceOf(ValidationError);
  expect(unavailable.message).toBe(
    "Agents use their owner's access. Share with the owner instead.",
  );
  expect(await rejection(repo().share(input(table.entityId, f.outsider, "view")))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await grants(table.entityId)).toEqual(before);
  const change = input(table.entityId, f.bob, "edit");
  await repo().share(change);
  const bob = tablesRepository(context(f.bob));
  expect(await rejection(bob.share(change))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(bob.share(input(table.entityId, f.bob, "owner")))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await events(table.entityId)).filter((event) => event.action === "shared")).toHaveLength(
    1,
  );
});

test("table sharing rolls back the grant, audit and request together", async () => {
  const ctx = context();
  const table = await tablesRepository(ctx).create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Rollback" }),
  );
  const before = await grants(table.entityId);
  const history = await events(table.entityId);
  const change = input(table.entityId, f.bob, "view");
  expect(
    await rejection(
      ctx.transaction(async (tx) => {
        await tablesRepository(tx).share(change);
        throw new Error("abort sharing");
      }),
    ),
  ).toMatchObject({ message: "abort sharing" });
  expect(await grants(table.entityId)).toEqual(before);
  expect(await events(table.entityId)).toEqual(history);
  expect(await repo().share(change)).toEqual({ tableId: table.entityId });
  expect(await grants(table.entityId)).toContainEqual({
    actorEntityId: f.bob,
    level: "view",
    isLastActiveOwner: false,
  });
});
