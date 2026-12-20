import { columnDefinition } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { provisionExtensionFields } from "../objects/extensions/catalog";
import { patchObjectExtensions, readObjectExtensions } from "../objects/extensions/repository";
import { companiesRepository } from "./companies";
import { queryCompanyObjects } from "./company-objects";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, {
    organizationId,
    actorEntityId,
    userId: new Map([
      [f.alice, "alice"],
      [f.bob, "bob"],
      [f.outsider, "outsider"],
    ]).get(actorEntityId),
  });
const activity = (entityId: string) =>
  f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, entityId))
    .orderBy(entityActivity.id);

test("company extensions drive live mixed projections, filters, writes and exact diffs with Tables disabled", async () => {
  await f.db
    .insert(organizationApps)
    .values([
      { organizationId: f.orgA, appId: "tables", enabled: false },
      { organizationId: f.orgA, appId: "crm", enabled: false },
    ])
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled: false },
    });
  const region = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Region",
    type: "text",
  });
  const score = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Score",
    type: "number",
  });
  await provisionExtensionFields(context(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [region, score],
  });
  const member = () => context(f.bob);
  const native = companiesRepository(member());
  const company = await native.createCompany({ name: "Customer", domain: "example.com" });
  const other = await native.createCompany({ name: "Other", domain: "other.test" });
  for (const [entityId, regionValue] of [
    [company.entityId, "North"],
    [other.entityId, "South"],
  ] as const) {
    const patched = await patchObjectExtensions(member(), {
      objectKey: "company",
      entityId,
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [region.id]: regionValue, [score.id]: 5 },
    });
    expect(patched.values).toEqual({ [region.id]: regionValue, [score.id]: 5 });
  }
  const page = await queryCompanyObjects(member(), {
    expectedSchemaVersion: 1,
    fieldIds: ["name", "domain", region.id],
    filters: [
      { fieldId: "domain", operator: "eq", value: "example.com" },
      { fieldId: region.id, operator: "eq", value: "North" },
      { fieldId: score.id, operator: "eq", value: 5 },
    ],
  });
  expect(page).toEqual({
    schemaVersion: 1,
    records: [
      {
        entityId: company.entityId,
        extensionVersion: 1,
        values: { name: "Customer", domain: "example.com", [region.id]: "North" },
      },
    ],
    afterEntityId: null,
  });
  expect(
    (
      await queryCompanyObjects(member(), {
        expectedSchemaVersion: 1,
        fieldIds: ["name", region.id],
        filters: [{ fieldId: score.id, operator: "eq", value: 100 }],
      })
    ).records,
  ).toEqual([]);
  const before = await activity(company.entityId);
  await patchObjectExtensions(member(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [region.id]: "West" },
  });
  const after = await activity(company.entityId);
  expect(
    after
      .filter((row) => !before.some((old) => old.id === row.id))
      .map(({ action, actorEntityId, changes }) => ({ action, actorEntityId, changes })),
  ).toEqual([
    {
      action: "updated",
      actorEntityId: f.bob,
      changes: { before: { [region.id]: "North" }, after: { [region.id]: "West" } },
    },
  ]);
  expect(after).toHaveLength(before.length + 1);
  const noOp = await patchObjectExtensions(member(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 2,
    set: { [region.id]: "West" },
  });
  expect(noOp.version).toBe(2);
  expect(await activity(company.entityId)).toEqual(after);

  const saved = await native.updateCompany(company.entityId, {
    name: " Renamed ",
    domain: "renamed.test",
    summary: "Native edit",
    [region.id]: "Must not replace the extension",
  });
  expect(saved).toEqual({
    entityId: company.entityId,
    entityType: "company",
    organizationId: f.orgA,
    name: "Renamed",
    domain: "renamed.test",
    website: null,
    summary: "Native edit",
    archivedAt: null,
  });
  expect((await native.getCompany(company.entityId)).company).toEqual(saved);
  expect(await native.listCompanies({ search: "Renamed" })).toEqual([saved]);
  await provisionExtensionFields(context(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 1,
    fields: [{ ...region, name: "Territory" }, score],
  });
  expect(
    await readObjectExtensions(member(), {
      objectKey: "company",
      entityId: company.entityId,
    }),
  ).toEqual({
    entityId: company.entityId,
    schemaVersion: 2,
    version: 2,
    values: { [region.id]: "West", [score.id]: 5 },
  });
  expect(
    (
      await queryCompanyObjects(member(), {
        expectedSchemaVersion: 2,
        fieldIds: ["name", "summary", region.id],
        filters: [{ fieldId: region.id, operator: "eq", value: "West" }],
      })
    ).records,
  ).toEqual([
    {
      entityId: company.entityId,
      extensionVersion: 2,
      values: { name: "Renamed", summary: "Native edit", [region.id]: "West" },
    },
  ]);
});

test("company extension acceptance rejects stale edits and rolls back native and extension changes together", async () => {
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Region",
    type: "text",
  });
  await provisionExtensionFields(context(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [field],
  });
  const native = companiesRepository(context());
  const company = await native.createCompany({ name: "Customer" });
  const patch = {
    objectKey: "company" as const,
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [field.id]: "North" },
  };
  await patchObjectExtensions(context(), patch);
  const before = await activity(company.entityId);
  expect(await rejection(patchObjectExtensions(context(), patch))).toMatchObject({
    name: "ConflictError",
  });
  expect(
    await rejection(
      context().transaction(async (tx) => {
        await companiesRepository(tx).updateCompany(company.entityId, { name: "Rolled back" });
        await patchObjectExtensions(tx, {
          ...patch,
          expectedVersion: 1,
          set: { [field.id]: "South" },
        });
        throw new Error("abort company edit");
      }),
    ),
  ).toMatchObject({ message: "abort company edit" });
  expect((await native.getCompany(company.entityId)).company).toEqual(company);
  expect(await readObjectExtensions(context(), patch)).toMatchObject({
    version: 1,
    values: { [field.id]: "North" },
  });
  expect(await activity(company.entityId)).toEqual(before);

  await provisionExtensionFields(context(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 1,
    fields: [{ ...field, name: "Area" }],
  });
  expect(
    await rejection(
      queryCompanyObjects(context(), {
        expectedSchemaVersion: 1,
        fieldIds: ["name", field.id],
      }),
    ),
  ).toMatchObject({ name: "ConflictError" });
  expect(
    await rejection(patchObjectExtensions(context(), { ...patch, expectedVersion: 1 })),
  ).toMatchObject({ name: "ConflictError" });
  expect(
    await rejection(
      patchObjectExtensions(context(f.outsider, f.orgB), {
        ...patch,
        expectedSchemaVersion: 2,
        expectedVersion: 1,
      }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  await companiesRepository(context(f.outsider, f.orgB)).createCompany({ name: "Foreign" });
  const page = await queryCompanyObjects(context(), {
    expectedSchemaVersion: 2,
    fieldIds: ["name", field.id],
  });
  expect(page.records.map((row) => row.entityId)).toEqual([company.entityId]);
  expect(
    await f.db
      .select()
      .from(entityActivity)
      .where(
        and(eq(entityActivity.entityId, company.entityId), eq(entityActivity.action, "updated")),
      ),
  ).toHaveLength(1);
});
