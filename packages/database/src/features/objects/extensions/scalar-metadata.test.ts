import { columnDefinition } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ConflictError } from "../../../errors";
import { entityGrants } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { recordMetadata } from "../../mcp/records/metadata";
import { readNativeMetadata } from "../discovery";
import { provisionExtensionFields } from "./catalog";
import { readScalarObjectExtensions } from "./repository";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });
const schema = async () => (await readNativeMetadata(ctx(), ["task"]))[0]!.extensionSchema!;
const provision = (expectedSchemaVersion: number) =>
  provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion,
    fields: [
      columnDefinition.parse({
        id: "00000000-0000-4000-8000-000000000001",
        name: "Area",
        type: "text",
      }),
    ],
  });

test("scalar metadata detects provisioning after an empty catalog snapshot, even without stored values", async () => {
  const task = await recordFixtures.task(ctx());
  const empty = await schema();
  expect(empty.revision).toBe(0);
  expect(await readScalarObjectExtensions(ctx(), empty, task.entityId)).toEqual({
    schemaVersion: 0,
    version: 0,
    values: {},
  });
  await provision(0);
  expect(await rejection(readScalarObjectExtensions(ctx(), empty, task.entityId))).toBeInstanceOf(
    ConflictError,
  );
  const current = await schema();
  await provision(1);
  expect(await rejection(readScalarObjectExtensions(ctx(), current, task.entityId))).toBeInstanceOf(
    ConflictError,
  );
});

test("a catalog snapshot is not a record grant and cannot bypass revocation, apps or organization scope", async () => {
  const task = await recordFixtures.task(ctx(f.bob));
  const { entity } = await ctx(f.bob).requireAccess(task.entityId, "view", { type: "task" });
  const catalog = await schema();
  expect(await rejection(readScalarObjectExtensions(ctx(), catalog, task.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: entity.accessEntityId,
    actorEntityId: f.alice,
    level: "view",
  });
  expect((await readScalarObjectExtensions(ctx(), catalog, task.entityId)).values).toEqual({});
  await f.db
    .delete(entityGrants)
    .where(
      and(
        eq(entityGrants.organizationId, f.orgA),
        eq(entityGrants.entityId, entity.accessEntityId),
        eq(entityGrants.actorEntityId, f.alice),
      ),
    );
  expect(await rejection(readScalarObjectExtensions(ctx(), catalog, task.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(readScalarObjectExtensions(ctx(f.outsider, f.orgB), catalog, task.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect(
    await rejection(readScalarObjectExtensions(ctx(f.bob), catalog, task.entityId)),
  ).toBeInstanceOf(AppDisabledError);
});

test("record metadata redacts exact extension targets without broadening them", async () => {
  const company = await recordFixtures.company(ctx());
  const target = await recordFixtures.table(ctx());
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Contracts",
    type: "record",
    types: ["table_row"],
  });
  await provisionExtensionFields(ctx(), {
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
  const { entity } = await ctx(f.bob).requireAccess(company.entityId, "view", { type: "company" });
  const metadata = await recordMetadata(ctx(f.bob), entity);
  expect(metadata.objects[0]?.fields.find((entry) => entry.id === field.id)?.reference).toEqual({
    target: { type: "unavailable" },
    inverse: "referenced_by_extension",
  });
  expect(metadata.extensions?.fields).toEqual([]);
  expect(JSON.stringify(metadata)).not.toContain(target.entityId);
});
