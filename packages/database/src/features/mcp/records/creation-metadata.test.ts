import { columnDefinition } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { objectsRepository } from "../../objects";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";
import { creationMetadata } from "./metadata";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (organizationId = f.orgA) =>
  new RepositoryContext(f.db, {
    organizationId,
    actorEntityId: organizationId === f.orgA ? f.alice : f.outsider,
    userId: organizationId === f.orgA ? "alice" : "outsider",
  });

for (const objectKey of ["company", "contact", "deal"] as const) {
  test(`${objectKey} creation discovery resolves authorization and catalog once`, async () => {
    await mcpFixture(f);
    const field = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Region",
      type: "select",
      options: [{ id: crypto.randomUUID(), name: "North" }],
    });
    await provisionExtensionFields(context(), {
      objectKey,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [field],
    });
    const recorded = recordQueries();
    const ctx = new RepositoryContext(recorded.db, context().scope);
    const metadata = await creationMetadata(ctx, objectKey);
    // One authorized snapshot supplies both shapes; no record or value reads are needed.
    expect({
      actors: recorded.queries.filter((query) => selectsFrom(query, "actors")).length,
      apps: recorded.queries.filter((query) => selectsFrom(query, "organization_apps")).length,
      catalog: recorded.queries.filter((query) => selectsFrom(query, "object_extension_schemas"))
        .length,
      total: recorded.queries.length,
    }).toEqual({ actors: 1, apps: 1, catalog: 1, total: 3 });
    expect<unknown>(metadata.extensions).toEqual({ schemaVersion: 1, fields: [field] });
    expect(metadata.objects[0]?.extensionRevision).toBe(1);
    expect(metadata.objects[0]?.fields.find((entry) => entry.id === field.id)).toMatchObject({
      label: "Region",
      type: "select",
      owner: "workspace",
    });
    expect(JSON.stringify(metadata)).not.toMatch(/"(binding|writeRevision|organizationId)"\s*:/);
  });
}

for (const objectKey of ["company", "contact", "deal"] as const) {
  test(`${objectKey} discovers authoritative schema without a record and reads scalar values on demand`, async () => {
    const fixture = await mcpFixture(f);
    const turn = dmTurn(fixture.dm.id);
    const field = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Region",
      type: "select",
      options: [{ id: crypto.randomUUID(), name: "North" }],
    });
    const reference = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Related company",
      type: "record",
      types: ["company"],
    });
    await provisionExtensionFields(context(), {
      objectKey,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [field, reference],
    });
    const foreign = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Other workspace secret",
      type: "text",
    });
    await provisionExtensionFields(context(f.orgB), {
      objectKey,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [foreign],
    });
    const tools = {
      deal: "get_crm_setup",
      company: "list_companies",
      contact: "list_contacts",
    } as const;
    const tool = tools[objectKey];
    const plain = await fixture.call(tool, {}, turn);
    expect(Object.hasOwn(plain, "metadata")).toBe(false);
    const discovered = await fixture.call(tool, { includeMetadata: true }, turn);
    if ("items" in discovered) expect(discovered.items).toEqual([]);
    expect<unknown>(discovered.metadata).toEqual({
      objects: [await objectsRepository(context()).get({ kind: "builtin", key: objectKey })],
      extensions: { schemaVersion: 1, fields: [field] },
    });
    const serialized = JSON.stringify(discovered.metadata);
    expect(serialized).not.toContain(foreign.id);
    expect(serialized).not.toContain('"binding"');
    const record = await recordFixtures[objectKey](context());
    const optionId = field.type === "select" ? field.options[0]!.id : "";
    await patchObjectExtensions(context(), {
      objectKey,
      entityId: record.entityId,
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [field.id]: optionId },
    });
    const read = await fixture.call(
      "get_record",
      { recordId: record.entityId, includeMetadata: true },
      turn,
    );
    expect(read.metadata?.extensions).toEqual({
      schemaVersion: 1,
      version: 1,
      fields: [field],
      values: { [field.id]: optionId },
    });
    const defaultRead = await fixture.call("get_record", { recordId: record.entityId }, turn);
    expect(Object.hasOwn(defaultRead, "metadata")).toBe(false);
    const foreignRecord = await recordFixtures[objectKey](context(f.orgB));
    expect(
      await rejection(
        fixture.call(
          "get_record",
          { recordId: foreignRecord.entityId, includeMetadata: true },
          turn,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    if (objectKey === "contact") {
      const identifierSearch = await fixture.call(
        "list_contacts",
        { email: "missing@example.com", includeMetadata: true },
        turn,
      );
      expect(identifierSearch.items).toEqual([]);
      expect(identifierSearch.metadata?.extensions).toEqual({ schemaVersion: 1, fields: [field] });
    }
  });
}

test("creation discovery redacts private exact targets and excludes reference schemas", async () => {
  await mcpFixture(f);
  const target = await recordFixtures.table(context());
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Private contracts",
    type: "record",
    types: ["table_row"],
  });
  await provisionExtensionFields(context(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [
      {
        ...field,
        reference: {
          target: { type: "table", tableId: target.entityId },
          inverse: "referenced_by_extension",
        },
      },
    ],
  });
  const bob = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.bob,
    userId: "bob",
  });
  const metadata = await creationMetadata(bob, "company");
  expect(metadata.extensions).toEqual({ schemaVersion: 1, fields: [] });
  expect(metadata.objects[0]?.fields.find((entry) => entry.id === field.id)?.reference).toEqual({
    target: { type: "unavailable" },
    inverse: "referenced_by_extension",
  });
  expect(JSON.stringify(metadata)).not.toContain(target.entityId);
});

test("disabled CRM blocks deal discovery but not core customer schema discovery", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "crm")));
  expect(
    await rejection(fixture.call("get_crm_setup", { includeMetadata: true }, turn)),
  ).toBeInstanceOf(AppDisabledError);
  for (const tool of ["list_companies", "list_contacts"] as const) {
    const result = await fixture.call(tool, { includeMetadata: true }, turn);
    expect(result.metadata?.objects).toHaveLength(1);
    expect(result.metadata?.extensions).toEqual({ schemaVersion: 0, fields: [] });
    expect(JSON.stringify(result.metadata)).not.toContain('"key":"deal"');
  }
});
