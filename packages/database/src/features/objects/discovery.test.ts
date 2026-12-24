import { columnDefinition } from "@substrate/contracts/objects/fields";

import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { enableCalendarApp } from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { objectsRepository } from "./discovery";
import { provisionExtensionFields } from "./extensions/catalog";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId: "alice" });

test("discovery composes native domains and extensions without mixing field IDs", async () => {
  const id = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id, name: "Country", type: "text" })],
  });
  await provisionExtensionFields(ctx(), {
    objectKey: "project",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id, name: "Name", type: "number" })],
  });
  const page = await objectsRepository(ctx()).discover();
  const company = page.builtins.find((object) => object.identity.key === "company")!;
  const project = page.builtins.find((object) => object.identity.key === "project")!;
  expect(company.fields.find((field) => field.id === id)).toMatchObject({
    type: "text",
    owner: "workspace",
    requiredForIdentity: false,
    canDelete: false,
  });
  const fields = page.builtins.flatMap((object) => object.fields);
  expect(new Set(fields.map((field) => field.canDelete))).toEqual(new Set([false]));
  expect(project.fields.find((field) => field.id === id)).toMatchObject({
    type: "number",
    owner: "workspace",
    label: "Name",
    requiredForIdentity: false,
  });
  expect(project.fields.find((field) => field.id === "name")).toMatchObject({
    label: "Name",
    requiredForIdentity: true,
  });
  expect(company.extensionRevision).toBe(1);
  expect(company.fields.find((field) => field.id === "name")?.owner).toBe("contacts");
  const serialized = JSON.stringify(page);
  expect(serialized).not.toContain('"binding"');
  expect(serialized).not.toContain('"values"');
});

for (const [key, primary] of [
  ["task", "title"],
  ["project", "name"],
  ["contact", "displayName"],
  ["company", "name"],
  ["contact_interaction", undefined],
  ["calendar", undefined],
  ["calendar_event", undefined],
  ["file", undefined],
  ["file_folder", undefined],
] as const) {
  test(`${key} protects only its declared primary field for identity`, async () => {
    if (key === "calendar" || key === "calendar_event") await enableCalendarApp(f.db, f.orgA);
    const object = await objectsRepository(ctx()).get({ kind: "builtin", key });
    expect(object.primaryFieldId).toBe(primary);
    const required = object.fields.filter((field) => field.requiredForIdentity);
    expect(required.map((field) => field.id)).toEqual(primary ? [primary] : []);
    if (key === "contact_interaction")
      expect(object.fields.find((field) => field.id === "summary")).toMatchObject({
        requiredForIdentity: false,
        canDelete: false,
      });
  });
}

test("disabled domains and inactive actors fail closed without disabling core company discovery", async () => {
  await f.db.update(organizationApps).set({ enabled: false });
  const page = await objectsRepository(ctx()).discover();
  const identities = page.builtins.map((object) => object.identity);
  expect(identities).toContainEqual({ kind: "builtin", key: "company" });
  expect(identities).not.toContainEqual({ kind: "builtin", key: "project" });
  expect(
    await rejection(objectsRepository(ctx()).get({ kind: "builtin", key: "table" })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(and(eq(actors.organizationId, f.orgA), eq(actors.entityId, f.bob)));
  expect(await rejection(objectsRepository(ctx(f.bob)).discover())).toBeInstanceOf(
    AccessDeniedError,
  );
});
