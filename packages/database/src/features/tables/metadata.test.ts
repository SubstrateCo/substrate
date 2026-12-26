import {
  createTable,
  updateTable,
  columnDefinition,
  type UpdateTable,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { tablesRepository } from "./repository";
import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const requestId = () => crypto.randomUUID();
const repo = (actorEntityId = f.alice, organizationId = f.orgA) =>
  tablesRepository(new RepositoryContext(f.db, { organizationId, actorEntityId }));
beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
});
const metadata = {
  description: "Customer records",
  aliases: ["Accounts"],
  terms: [{ name: "Account", definition: "A customer company." }],
  rules: [],
  actions: [],
};

test("table metadata persists across create, read, list, sparse updates, replay and clear", async () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Company",
    type: "record",
    types: ["company"],
    description: "The customer company.",
    inverseName: "Customer records",
  });
  const input = createTable.parse({
    requestId: requestId(),
    name: "Customers",
    columns: [column],
    ...metadata,
  });
  const table = await repo().create(input);
  expect(table).toMatchObject({ ...metadata, columns: [column] });
  expect(await repo().create(input)).toEqual(table);
  expect(await repo().get(table.entityId)).toMatchObject(metadata);
  expect((await repo().list()).find((item) => item.entityId === table.entityId)).toMatchObject(
    metadata,
  );
  const update = updateTable.parse({
    requestId: requestId(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    name: "Renamed",
  });
  const updated = await repo().update(update);
  expect(updated).toMatchObject({ ...metadata, columns: [column], schemaVersion: 2 });
  expect(await repo().update(update)).toEqual(updated);
  const clear = { description: "", aliases: [], terms: [], rules: [], actions: [] };
  expect(
    await repo().update(
      updateTable.parse({
        requestId: requestId(),
        tableId: table.entityId,
        expectedSchemaVersion: 2,
        ...clear,
      }),
    ),
  ).toMatchObject(clear);
  expect(await repo().get(table.entityId)).toMatchObject({ ...clear, columns: [column] });
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.requestId, update.requestId));
  expect(audit!.changes).toMatchObject({ before: metadata, after: metadata });
});

test("table metadata writes respect access, organization and schema versions", async () => {
  const table = await repo().create(
    createTable.parse({ requestId: requestId(), name: "Customers", ...metadata }),
  );
  const write = (expectedSchemaVersion = 1) =>
    updateTable.parse({
      requestId: requestId(),
      tableId: table.entityId,
      expectedSchemaVersion,
      description: "Changed",
    });
  expect(await rejection(repo(f.bob).update(write()))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo(f.alice, f.orgB).update(write()))).toBeInstanceOf(AccessDeniedError);
  await repo().update(write());
  expect(await rejection(repo().update(write()))).toBeInstanceOf(ConflictError);
  expect(await repo().get(table.entityId)).toMatchObject({
    ...metadata,
    description: "Changed",
    schemaVersion: 2,
  });
});

test("merged automation rejects invalid creation and schema edits without partial writes", async () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Status",
    type: "text",
  });
  const rule = {
    id: crypto.randomUUID(),
    name: "Ready",
    filters: [{ fieldId: column.id, operator: "eq", value: "Ready" }],
  };
  const action = {
    id: crypto.randomUUID(),
    name: "Finish",
    ruleId: rule.id,
    set: { [column.id]: "Done" },
  };
  expect(
    await rejection(
      repo().create(
        createTable.parse({
          requestId: requestId(),
          name: "Invalid automation",
          columns: [column],
          rules: [{ ...rule, filters: [{ ...rule.filters[0], fieldId: crypto.randomUUID() }] }],
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await repo().list()).toEqual([]);
  const table = await repo().create(
    createTable.parse({
      requestId: requestId(),
      name: "Workflow",
      columns: [column],
      rules: [rule],
      actions: [action],
    }),
  );
  expect(await repo().get(table.entityId)).toMatchObject({ rules: [rule], actions: [action] });
  const edit = (changes: Partial<UpdateTable>) =>
    updateTable.parse({
      requestId: requestId(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      name: "Must roll back",
      ...changes,
    });
  expect(await rejection(repo().update(edit({ rules: [] })))).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      repo().update(edit({ columns: [{ ...column, retired: true }], primaryColumnId: null })),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(repo().update(edit({ actions: [{ ...action, set: { [column.id]: 42 } }] }))),
  ).toBeInstanceOf(ValidationError);
  expect(await repo().get(table.entityId)).toMatchObject({
    name: "Workflow",
    schemaVersion: 1,
    columns: [column],
    rules: [rule],
    actions: [action],
  });
  expect(
    await repo().update(
      edit({
        name: "Cleared workflow",
        columns: [{ ...column, retired: true }],
        primaryColumnId: null,
        rules: [],
        actions: [],
      }),
    ),
  ).toMatchObject({ schemaVersion: 2, rules: [], actions: [] });
});
