import { columnDefinition } from "@substrate/contracts/objects/fields";

import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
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
    fields: [columnDefinition.parse({ id, name: "Region", type: "text" })],
  });
  await provisionExtensionFields(ctx(), {
    objectKey: "project",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id, name: "Score", type: "number" })],
  });
  const page = await objectsRepository(ctx()).discover();
  const company = page.builtins.find((object) => object.identity.key === "company")!;
  const project = page.builtins.find((object) => object.identity.key === "project")!;
  expect(company.fields.find((field) => field.id === id)).toMatchObject({
    type: "text",
    owner: "workspace",
  });
  expect(project.fields.find((field) => field.id === id)).toMatchObject({
    type: "number",
    owner: "workspace",
  });
  expect(company.extensionRevision).toBe(1);
  expect(company.fields.find((field) => field.id === "name")?.owner).toBe("contacts");
  const serialized = JSON.stringify(page);
  expect(serialized).not.toContain('"binding"');
  expect(serialized).not.toContain('"values"');
});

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
