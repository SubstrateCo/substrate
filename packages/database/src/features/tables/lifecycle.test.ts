import { createTable, mutateRows, shareTable } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { archiveTable } from "./lifecycle";
import { tablesRepository } from "./repository";
import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });
const requestId = () => crypto.randomUUID();

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
});

test("table owners archive and restore without losing rows or repeating lifecycle activity", async () => {
  const ctx = context();
  const tables = tablesRepository(ctx);
  const table = await tables.create(createTable.parse({ requestId: requestId(), name: "Tracker" }));
  const write = () =>
    mutateRows.parse({
      requestId: requestId(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    });
  const created = await tables.mutate(write());
  await archiveTable(ctx, table.entityId, true);
  await archiveTable(ctx, table.entityId, true);
  expect((await tables.get(table.entityId)).archived).toBe(true);
  expect((await tables.list()).find((item) => item.entityId === table.entityId)?.archived).toBe(
    true,
  );
  expect((await tables.row(created.rows[0]!.entityId)).entityId).toBe(created.rows[0]!.entityId);
  expect(await rejection(tables.mutate(write()))).toBeInstanceOf(ValidationError);

  await archiveTable(ctx, table.entityId, false);
  expect((await tables.get(table.entityId)).archived).toBe(false);
  expect((await tables.mutate(write())).rows).toHaveLength(1);
  const activity = await f.db
    .select({ action: entityActivity.action })
    .from(entityActivity)
    .where(eq(entityActivity.entityId, table.entityId));
  expect(activity.filter((event) => event.action === "archived")).toHaveLength(1);
  expect(activity.filter((event) => event.action === "restored")).toHaveLength(1);
});

test("editing grants and other organizations cannot archive or restore a table", async () => {
  const ctx = context();
  const tables = tablesRepository(ctx);
  const table = await tables.create(createTable.parse({ requestId: requestId(), name: "Private" }));
  await tables.share(
    shareTable.parse({
      requestId: requestId(),
      tableId: table.entityId,
      actorEntityId: f.bob,
      level: "edit",
    }),
  );
  for (const archived of [true, false]) {
    expect(await rejection(archiveTable(context(f.bob), table.entityId, archived))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(
      await rejection(archiveTable(context(f.alice, f.orgB), table.entityId, archived)),
    ).toBeInstanceOf(AccessDeniedError);
  }
  expect((await tables.get(table.entityId)).archived).toBe(false);
});
