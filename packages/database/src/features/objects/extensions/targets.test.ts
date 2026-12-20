import {
  columnDefinition,
  createTable,
  mutateRows,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { extensionDefinition } from "../../../core/objects/extensions/definition";
import { objectExtensionReferences } from "../../../core/objects/extensions/schema";
import type { ExtensionColumn } from "../../../core/objects/extensions/types";
import { RepositoryContext } from "../../../core/repository-context";
import {
  AccessDeniedError,
  ConflictError,
  ValidationError,
  postgresErrorCode,
  violatedConstraint,
} from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { tablesRepository } from "../../tables/repository";
import { objectsRepository } from "../discovery";
import { provisionExtensionFields, readExtensionSchema } from "./catalog";
import { patchObjectExtensions, readObjectExtensions } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });
const field = () =>
  columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Contract",
    type: "record",
    types: ["table_row"],
  });
const constrained = (column: TableColumn, tableId: string): ExtensionColumn => ({
  ...column,
  reference: { target: { type: "table", tableId }, inverse: "referenced_by_extension" },
});
const provision = (fields: ExtensionColumn[], expectedSchemaVersion = 0) =>
  provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion,
    fields,
  });
async function table(context: RepositoryContext, name: string) {
  await context.db
    .insert(organizationApps)
    .values({
      organizationId: context.scope.organizationId,
      appId: "tables",
      enabled: true,
    })
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled: true },
    });
  const repo = tablesRepository(context);
  const made = await repo.create(createTable.parse({ requestId: crypto.randomUUID(), name }));
  const { rows } = await repo.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: made.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    }),
  );
  return { tableId: made.entityId, rowId: rows[0]!.entityId };
}

test("exact extension targets validate existing cells, actual membership, revisions and database keys", async () => {
  const source = await recordFixtures.company(ctx());
  const contracts = await table(ctx(), "Contracts");
  const orders = await table(ctx(), "Orders");
  const column = field();
  await provision([column]);
  const base = { objectKey: "company" as const, entityId: source.entityId };
  await patchObjectExtensions(ctx(), {
    ...base,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [column.id]: [orders.rowId] },
  });
  expect(await rejection(provision([constrained(column, contracts.tableId)], 1))).toBeInstanceOf(
    ValidationError,
  );
  expect((await readExtensionSchema(ctx(), "company")).revision).toBe(1);
  expect((await readObjectExtensions(ctx(), base)).version).toBe(1);
  await patchObjectExtensions(ctx(), {
    ...base,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    clear: [column.id],
  });
  const schema = await provision([constrained(column, contracts.tableId)], 1);
  expect(extensionDefinition(f.orgA, schema).fields[column.id]!.reference).toEqual({
    target: { type: "table", tableId: contracts.tableId },
    inverse: "referenced_by_extension",
  });
  expect(
    await rejection(
      patchObjectExtensions(ctx(), {
        ...base,
        expectedSchemaVersion: 2,
        expectedVersion: 2,
        set: { [column.id]: [orders.rowId] },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      patchObjectExtensions(ctx(f.bob), {
        ...base,
        expectedSchemaVersion: 2,
        expectedVersion: 2,
        set: { [column.id]: [contracts.rowId] },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const hiddenWrongTable = await rejection(
    patchObjectExtensions(ctx(f.bob), {
      ...base,
      expectedSchemaVersion: 2,
      expectedVersion: 2,
      set: { [column.id]: [orders.rowId] },
    }),
  );
  expect(hiddenWrongTable.message).toBe("A referenced record is unavailable.");
  const saved = await patchObjectExtensions(ctx(), {
    ...base,
    expectedSchemaVersion: 2,
    expectedVersion: 2,
    set: { [column.id]: [contracts.rowId] },
  });
  expect(saved.version).toBe(3);
  expect(
    await rejection(
      patchObjectExtensions(ctx(), {
        ...base,
        expectedSchemaVersion: 1,
        expectedVersion: 3,
        clear: [column.id],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  const wrongTable = await rejection(
    f.db.insert(objectExtensionReferences).values({
      organizationId: f.orgA,
      objectKey: "company",
      entityId: source.entityId,
      fieldId: column.id,
      referencedEntityId: orders.rowId,
      kind: `record:${contracts.tableId}`,
      position: 0,
    }),
  );
  expect(postgresErrorCode(wrongTable)).toBe("23503");
  expect(violatedConstraint(wrongTable)).toBe("obj_ext_refs_target_container_fk");
  const omittedTarget = await rejection(
    f.db.insert(objectExtensionReferences).values({
      organizationId: f.orgA,
      objectKey: "company",
      entityId: source.entityId,
      fieldId: column.id,
      referencedEntityId: orders.rowId,
      position: 0,
    }),
  );
  expect(postgresErrorCode(omittedTarget)).toBe("23503");
  expect(violatedConstraint(omittedTarget)).toBe("obj_ext_refs_field_fk");
});

test("narrowing preserves compatible cells and cannot race an incompatible reference insert", async () => {
  const source = await recordFixtures.company(ctx());
  const contracts = await table(ctx(), "Contracts");
  const orders = await table(ctx(), "Orders");
  const column = field();
  await provision([column]);
  const base = { objectKey: "company" as const, entityId: source.entityId };
  await patchObjectExtensions(ctx(), {
    ...base,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [column.id]: [contracts.rowId] },
  });
  await provision([constrained(column, contracts.tableId)], 1);
  expect((await readObjectExtensions(ctx(), base)).values[column.id]).toMatchObject([
    { entityId: contracts.rowId },
  ]);
  expect((await f.db.select().from(objectExtensionReferences))[0]!.kind).toBe(
    `record:${contracts.tableId}`,
  );

  // Reopen the broad binding without dropping the existing cell, then race another narrowing.
  await provision([column], 2);
  const results = await Promise.allSettled([
    provision([constrained(column, contracts.tableId)], 3),
    patchObjectExtensions(ctx(), {
      ...base,
      expectedSchemaVersion: 3,
      expectedVersion: 1,
      set: { [column.id]: [orders.rowId] },
    }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const schema = await readExtensionSchema(ctx(), "company");
  const stored = await f.db.select().from(objectExtensionReferences);
  const exact = schema.fields[0]!.definition.reference?.target.type === "table";
  expect(exact && stored[0]!.referencedEntityId === orders.rowId).toBe(false);
});

test("precise target metadata is authorized at provisioning and redacted by real discovery", async () => {
  const target = await table(ctx(), "Contracts");
  const column = field();
  await provision([constrained(column, target.tableId)]);
  const describe = async (actorEntityId: string) => {
    const object = await objectsRepository(ctx(actorEntityId)).get({
      kind: "builtin",
      key: "company",
    });
    return object.fields.find((item) => item.id === column.id)!.reference;
  };
  expect(await describe(f.alice)).toEqual({
    target: { type: "table", tableId: target.tableId },
    inverse: "referenced_by_extension",
  });
  expect(await describe(f.bob)).toEqual({
    target: { type: "unavailable" },
    inverse: "referenced_by_extension",
  });
  const listed = await objectsRepository(ctx(f.bob)).discover();
  expect(
    listed.builtins
      .find((object) => object.identity.kind === "builtin" && object.identity.key === "company")!
      .fields.find((item) => item.id === column.id)!.reference,
  ).toEqual({
    target: { type: "unavailable" },
    inverse: "referenced_by_extension",
  });
  const foreign = await table(ctx(f.outsider, f.orgB), "Foreign");
  expect(await rejection(provision([constrained(column, foreign.tableId)], 1))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await readExtensionSchema(ctx(), "company")).revision).toBe(1);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "tables"));
  expect(await describe(f.alice)).toEqual({
    target: { type: "unavailable" },
    inverse: "referenced_by_extension",
  });
});
