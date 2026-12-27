import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { objectsRepository } from "../../objects/discovery";
import { tablesRepository } from "../../tables/repository";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
});

test("object discovery searches aliases and terminology and shares metadata with table reads", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const field = crypto.randomUUID();
  const metadata = {
    description: "Customer intake",
    aliases: ["Prospects"],
    terms: [{ name: "MQL", definition: "Marketing qualified lead" }],
  };
  const table = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "Pipeline",
      ...metadata,
      columns: [{ id: field, name: "Name", type: "text", description: "Customer name" }],
    },
    turn,
  );
  expect(table).toMatchObject(metadata);
  for (const query of ["prosPECT", "MQL", "qualified lead"]) {
    const discovered = await fixture.call("discover_objects", { query }, turn);
    expect(discovered.items).toMatchObject([
      {
        identity: { kind: "table", tableId: table.entityId },
        ...metadata,
        fields: [{ id: field, description: "Customer name" }],
      },
    ]);
    expect((await fixture.call("list_custom_tables", { query }, turn)).items).toMatchObject([
      { entityId: table.entityId, ...metadata },
    ]);
  }
  const read = await fixture.call(
    "get_records",
    { recordId: table.entityId, includeMetadata: true },
    turn,
  );
  expect(read.metadata?.objects).toMatchObject([
    { ...metadata, fields: [{ id: field, description: "Customer name" }] },
  ]);
  const changed = await fixture.call(
    "update_custom_tables",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      description: "Updated intake",
    },
    turn,
  );
  expect(changed).toMatchObject({ ...metadata, description: "Updated intake" });
  const row = await fixture.call(
    "update_custom_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: changed.schemaVersion,
      updates: [{ action: "create", values: { [field]: "Acme" } }],
    },
    turn,
  );
  const rowRead = await fixture.call(
    "get_records",
    { recordId: row.records[0]!.recordId, includeMetadata: true },
    turn,
  );
  expect(rowRead.metadata?.objects).toMatchObject([
    { identity: { kind: "table", tableId: table.entityId }, aliases: metadata.aliases },
  ]);
  const definitions = await fixture.call("discover_objects", {}, turn);
  const serialized = JSON.stringify(definitions);
  expect(serialized).not.toContain('"binding"');
  expect(serialized).not.toContain("Acme");
  const protectedFields = definitions.builtins.flatMap((object) =>
    object.fields.filter((column) => column.protected),
  );
  expect(protectedFields.length).toBeGreaterThan(0);
  expect(protectedFields.every((column) => !column.operations.includes("write"))).toBe(true);
});

test("discovery hides private tables and redacts exact targets after access is revoked", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const bob = f.forActor(f.bob);
  const target = await tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob, userId: "bob" }),
  ).create({
    requestId: crypto.randomUUID(),
    name: "Private customers",
    aliases: ["Secret alias"],
    columns: [],
  });
  await bob.permissions.grant({
    entityId: target.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const reference = crypto.randomUUID();
  const source = await fixture.call(
    "create_custom_tables",
    {
      requestId: crypto.randomUUID(),
      name: "Orders",
      columns: [
        {
          id: reference,
          name: "Customer",
          type: "record",
          types: ["table_row"],
          targetTableId: target.entityId,
          inverseName: "Orders",
        },
      ],
    },
    turn,
  );
  await bob.permissions.revoke({ entityId: target.entityId, actorEntityId: f.alice });
  expect((await fixture.call("discover_objects", { query: "secret alias" }, turn)).items).toEqual(
    [],
  );
  expect((await fixture.call("list_custom_tables", { query: "secret alias" }, turn)).items).toEqual(
    [],
  );
  const discovery = await fixture.call("discover_objects", { query: "Orders" }, turn);
  expect(discovery.items[0]?.fields[0]?.reference).toEqual({
    target: { type: "unavailable" },
    inverse: "referenced_by_row",
    inverseName: "Orders",
  });
  expect(JSON.stringify(discovery)).not.toContain(target.entityId);
  const read = await fixture.call(
    "get_records",
    { recordId: source.entityId, includeMetadata: true },
    turn,
  );
  expect(read.metadata?.objects[0]?.fields[0]?.reference).toEqual({
    target: { type: "unavailable" },
    inverse: "referenced_by_row",
    inverseName: "Orders",
  });
  expect(
    await rejection(
      fixture.call("get_records", { recordId: target.entityId, includeMetadata: true }, turn),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const foreign = new RepositoryContext(f.db, {
    organizationId: f.orgB,
    actorEntityId: f.alice,
    userId: "alice",
  });
  expect(
    await rejection(objectsRepository(foreign).get({ kind: "table", tableId: source.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("discovery filters before pagination and excludes disabled custom definitions", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const ids: string[] = [];
  for (const name of ["First", "Second"]) {
    const table = await fixture.call(
      "create_custom_tables",
      { requestId: crypto.randomUUID(), name, aliases: ["Shared alias"] },
      turn,
    );
    ids.push(table.entityId);
  }
  const first = await fixture.call("discover_objects", { query: "shared alias", limit: 1 }, turn);
  expect(first.items).toHaveLength(1);
  expect(first.nextCursor).toEqual(expect.any(String));
  const last = await fixture.call(
    "discover_objects",
    { query: "shared alias", limit: 1, cursor: first.nextCursor! },
    turn,
  );
  expect(last.nextCursor).toBeNull();
  expect([...first.items, ...last.items].map((object) => object.identity)).toEqual(
    ids.sort().map((tableId) => ({ kind: "table", tableId })),
  );
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  const disabled = await fixture.call("discover_objects", {}, turn);
  expect(disabled.items).toEqual([]);
  expect(disabled.builtins.some((object) => object.name === "company")).toBe(true);
  expect(disabled.builtins.some((object) => object.name === "table")).toBe(false);
});
