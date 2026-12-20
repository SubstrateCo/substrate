import { columnDefinition, createTable, type TableColumn } from "@substrate/contracts/tables/input";

import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { provisionReferenceTarget } from "../tables/reference-definitions";
import { tablesRepository } from "../tables/repository";
import { objectsRepository } from "./discovery";
import { provisionExtensionFields } from "./extensions/catalog";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });
const table = (name: string, columns: TableColumn[] = [], context = ctx()) =>
  tablesRepository(context).create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name,
      columns,
    }),
  );
const share = (tableId: string, actorEntityId: string, level: "view" | null = "view") =>
  tablesRepository(ctx()).share({ requestId: crypto.randomUUID(), tableId, actorEntityId, level });

beforeEach(async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
});

test("discovery composes native domains, extensions and custom Tables without mixing field IDs", async () => {
  const id = crypto.randomUUID();
  const companyField = columnDefinition.parse({ id, name: "Region", type: "text" });
  const dealField = columnDefinition.parse({ id, name: "Score", type: "number" });
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [companyField],
  });
  await provisionExtensionFields(ctx(), {
    objectKey: "deal",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [dealField],
  });
  const custom = await table("Customers", [
    columnDefinition.parse({ id, name: "Ready", type: "checkbox" }),
  ]);
  const page = await objectsRepository(ctx()).discover();
  const company = page.builtins.find(
    (object) => object.identity.kind === "builtin" && object.identity.key === "company",
  )!;
  const deal = page.builtins.find(
    (object) => object.identity.kind === "builtin" && object.identity.key === "deal",
  )!;
  expect(company.fields.find((field) => field.id === id)).toMatchObject({
    type: "text",
    owner: "workspace",
  });
  expect(deal.fields.find((field) => field.id === id)).toMatchObject({
    type: "number",
    owner: "workspace",
  });
  expect(
    page.tables.find(
      (object) => object.identity.kind === "table" && object.identity.tableId === custom.entityId,
    )?.fields,
  ).toContainEqual(expect.objectContaining({ id, type: "checkbox" }));
  expect(company.extensionRevision).toBe(1);
  expect(company.fields.find((field) => field.id === "name")?.owner).toBe("contacts");
  expect(deal.fields.find((field) => field.id === "stageId")?.operations).not.toContain("write");
  const serialized = JSON.stringify(page);
  expect(serialized).not.toContain('"binding"');
  expect(serialized).not.toContain('"values"');
});

test("human/interface and agent contexts discover only their existing grants, not admin or foreign access", async () => {
  const alicePrivate = await table("Alice private");
  const bobPrivate = await table("Bob private", [], ctx(f.bob));
  const agent = await ownedAgent(f, "bob");
  for (const reader of [ctx(f.bob), ctx(agent.actorId)]) {
    const discovered = await objectsRepository(reader).discover();
    const identities = discovered.tables.map((object) => object.identity);
    expect(identities).toContainEqual({
      kind: "table",
      tableId: bobPrivate.entityId,
    });
    expect(identities).not.toContainEqual({
      kind: "table",
      tableId: alicePrivate.entityId,
    });
    expect(
      await rejection(
        objectsRepository(reader).get({ kind: "table", tableId: alicePrivate.entityId }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  // Alice is the workspace admin, but still cannot discover Bob's private definition.
  expect(
    await rejection(objectsRepository(ctx()).get({ kind: "table", tableId: bobPrivate.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      objectsRepository(ctx(f.outsider, f.orgB)).get({
        kind: "table",
        tableId: alicePrivate.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await share(alicePrivate.entityId, f.bob);
  expect(
    (
      await objectsRepository(ctx(agent.actorId)).get({
        kind: "table",
        tableId: alicePrivate.entityId,
      })
    ).name,
  ).toBe("Alice private");
  await share(alicePrivate.entityId, f.bob, null);
  expect(
    await rejection(
      objectsRepository(ctx(agent.actorId)).get({
        kind: "table",
        tableId: alicePrivate.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("precise targets require access at both ends and never fall back to broad table_row targets", async () => {
  const target = await table("Private Contracts");
  const reference = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Contract",
    type: "record",
    types: ["table_row"],
  });
  const source = await table("Renewals", [reference]);
  await provisionReferenceTarget(ctx(), {
    tableId: source.entityId,
    fieldId: reference.id,
    targetTableId: target.entityId,
    expectedSchemaVersion: 1,
  });
  await share(source.entityId, f.bob);
  const identity = { kind: "table", tableId: source.entityId } as const;
  const owner = await objectsRepository(ctx()).get(identity);
  expect(owner.revision).toBe(2);
  expect(owner.fields[0]?.reference?.target).toEqual({ type: "table", tableId: target.entityId });
  const hidden = await objectsRepository(ctx(f.bob)).get(identity);
  expect(hidden.fields[0]?.reference?.target).toEqual({ type: "unavailable" });
  const serialized = JSON.stringify(hidden);
  expect(serialized).not.toContain(target.entityId);
  expect(serialized).not.toContain("Private Contracts");
  await share(target.entityId, f.bob);
  expect((await objectsRepository(ctx(f.bob)).get(identity)).fields[0]?.reference?.target).toEqual({
    type: "table",
    tableId: target.entityId,
  });
});

test("disabled domains and inactive actors fail closed without disabling core company discovery", async () => {
  const custom = await table("Tracker");
  await f.db.update(organizationApps).set({ enabled: false });
  const page = await objectsRepository(ctx()).discover();
  expect(page.tables).toEqual([]);
  const identities = page.builtins.map((object) => object.identity);
  expect(identities).toContainEqual({
    kind: "builtin",
    key: "company",
  });
  expect(identities).not.toContainEqual({
    kind: "builtin",
    key: "deal",
  });
  expect(
    await rejection(objectsRepository(ctx()).get({ kind: "table", tableId: custom.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(and(eq(actors.organizationId, f.orgA), eq(actors.entityId, f.bob)));
  expect(await rejection(objectsRepository(ctx(f.bob)).discover())).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("discovery has a constant four-statement budget with bounded keyset pages and no detail hydration", async () => {
  await table("First");
  const small = await measureDatabaseWork(() => objectsRepository(ctx()).discover({ limit: 20 }));
  for (let index = 0; index < 7; index++) await table(`Table ${index}`);
  const larger = await measureDatabaseWork(() => objectsRepository(ctx()).discover({ limit: 20 }));
  expect(small.result.tables).toHaveLength(1);
  expect(larger.result.tables).toHaveLength(8);
  // Actor, enabled apps, all native extension schemas, and the authorized Tables catalog page.
  expect(small.statements).toBeLessThanOrEqual(4);
  expect(larger.statements).toBeLessThanOrEqual(4);
  const detailComposition = await measureDatabaseWork(async () => {
    const repository = tablesRepository(ctx());
    const tables = await repository.list();
    return Promise.all(tables.map((table) => repository.get(table.entityId)));
  });
  expect(detailComposition.result.map((table) => table.entityId).toSorted()).toEqual(
    larger.result.tables
      .flatMap((object) => (object.identity.kind === "table" ? [object.identity.tableId] : []))
      .toSorted(),
  );
  expect(larger.statements).toBeLessThan(detailComposition.statements);
  const first = await objectsRepository(ctx()).discover({ limit: 3 });
  const second = await objectsRepository(ctx()).discover({
    limit: 3,
    afterTableId: first.afterTableId!,
  });
  expect(first.tables).toHaveLength(3);
  expect(second.tables).toHaveLength(3);
  expect(
    new Set(
      [...first.tables, ...second.tables].map((object) =>
        object.identity.kind === "table" ? object.identity.tableId : "",
      ),
    ).size,
  ).toBe(6);
});
