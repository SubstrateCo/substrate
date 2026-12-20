import { columnDefinition, createTable } from "@substrate/contracts/tables/input";

import { actors } from "../../../core/actors/schema";
import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { objectsRepository } from "../../objects/discovery";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { provisionReferenceTarget } from "../../tables/reference-definitions";
import { tablesRepository } from "../../tables/repository";
import { compatibleBinding, objectDefinition } from "./object-definitions";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });

async function table() {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Stage",
    type: "text",
  });
  return tablesRepository(ctx()).create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Watch", columns: [field] }),
  );
}

test("watch resolution rejects disabled Tables, inactive actors, private and foreign definitions", async () => {
  const custom = await table();
  expect(await objectDefinition(ctx(f.bob), custom.entityId)).toBeNull();
  expect(await objectDefinition(ctx(f.outsider, f.orgB), custom.entityId)).toBeNull();
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(and(eq(actors.organizationId, f.orgA), eq(actors.entityId, f.alice)));
  expect(await objectDefinition(ctx(), custom.entityId)).toBeNull();
  await f.db
    .update(actors)
    .set({ disabledAt: null })
    .where(and(eq(actors.organizationId, f.orgA), eq(actors.entityId, f.alice)));
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await objectDefinition(ctx(), custom.entityId)).toBeNull();
});

test("watch and discovery share extension ownership and option codecs", async () => {
  const fieldId = crypto.randomUUID();
  const optionId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "review",
    expectedSchemaVersion: 0,
    fields: [
      {
        id: fieldId,
        name: "Stage",
        type: "select",
        options: [{ id: optionId, name: "Review" }],
      },
    ],
  });
  const discovered = await objectsRepository(ctx()).get({ kind: "builtin", key: "company" });
  const definition = (await objectDefinition(ctx(), "company"))!;
  const fields = [{ id: fieldId, type: "select" as const, owner: "review" }];
  expect(definition.fields).toContainEqual(fields[0]!);
  expect(discovered.fields).toContainEqual(expect.objectContaining(fields[0]!));
  expect(discovered.extensionRevision).toBe(1);
  expect(
    compatibleBinding(fields, [{ fieldId, operator: "equals", value: optionId }], definition),
  ).toBe(true);
  expect(
    compatibleBinding(
      fields,
      [
        {
          fieldId,
          operator: "equals",
          value: crypto.randomUUID(),
        },
      ],
      definition,
    ),
  ).toBe(false);
  expect(compatibleBinding([{ ...fields[0]!, owner: "other" }], [], definition)).toBe(false);
});

test("watch resolution keeps the same exact table reference target as discovery", async () => {
  const target = await table();
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Contract",
    type: "record",
    types: ["table_row"],
  });
  const source = await tablesRepository(ctx()).create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Renewals",
      columns: [field],
    }),
  );
  await provisionReferenceTarget(ctx(), {
    tableId: source.entityId,
    fieldId: field.id,
    targetTableId: target.entityId,
    expectedSchemaVersion: 1,
  });
  const discovered = await objectsRepository(ctx()).get({
    kind: "table",
    tableId: source.entityId,
  });
  const definition = (await objectDefinition(ctx(), source.entityId))!;
  const reference = {
    fieldId: field.id,
    owner: { type: "workspace", tableId: source.entityId },
    cardinality: "one",
    target: { type: "table", tableId: target.entityId },
    inverse: "referenced_by_row",
  } as const;
  expect(discovered.fields[0]?.reference).toEqual(reference);
  expect(definition.revision).toBe(discovered.revision);
  expect(definition.object).toHaveProperty("references", new Map([[field.id, reference]]));
});
