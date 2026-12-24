import { columnDefinition } from "@substrate/contracts/objects/fields";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { changeObjectFieldAvailability } from "../field-availability";
import { provisionExtensionFields } from "./catalog";
import { extensionBacklinks, patchObjectExtensions, readObjectExtensions } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
const field = (type: "company" | "project") =>
  columnDefinition.parse({
    id: crypto.randomUUID(),
    name: type,
    type: "record",
    types: [type],
    multiple: false,
  });

test("restoring a project reference after a move keeps it hidden until the task returns", async () => {
  await f.verifyEmails();
  const ctx = context();
  const bob = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob });
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Private" });
  const destination = await repos.projects.create({ name: "Shared" });
  await repos.projects.share(destination.entityId, f.bob, "view");
  const task = await repos.tasks.create({ projectEntityId: source.entityId, title: "Move" });
  const privateTarget = await recordFixtures.company(ctx);
  const sharedTarget = await recordFixtures.company(ctx);
  const local = field("company");
  const shared = field("company");
  const record = { objectKey: "task" as const, entityId: task.entityId };
  const scope = { objectKey: "task" as const, fieldId: local.id, projectEntityId: source.entityId };
  await provisionExtensionFields(ctx, {
    objectKey: "task",
    owner: `project-task:${source.entityId}`,
    expectedSchemaVersion: 0,
    fields: [local],
  });
  await provisionExtensionFields(ctx, {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 1,
    fields: [shared],
  });
  await patchObjectExtensions(ctx, {
    ...record,
    expectedSchemaVersion: 2,
    expectedVersion: 0,
    set: { [local.id]: [privateTarget.entityId], [shared.id]: [sharedTarget.entityId] },
  });
  const edges = async (user: string, id: string, relation: string) =>
    (await f.context(user).related(id)).structure!.items
      .filter((item) => item.relation === relation)
      .map((item) => item.entityId);
  await changeObjectFieldAvailability(ctx, {
    ...scope,
    action: "retire",
    expectedSchemaVersion: 2,
  });
  await repos.tasks.move(task.entityId, source.entityId, destination.entityId, null);
  await changeObjectFieldAvailability(ctx, {
    ...scope,
    action: "restore",
    expectedSchemaVersion: 3,
  });

  expect(Object.keys((await readObjectExtensions(bob, record)).values)).toEqual([shared.id]);
  expect(await edges("bob", task.entityId, "extension_reference")).toEqual([
    sharedTarget.entityId,
  ]);
  expect(await edges("bob", privateTarget.entityId, "referenced_by_extension")).toEqual([]);
  expect(await extensionBacklinks(bob, privateTarget.entityId)).toEqual([]);
  expect(await extensionBacklinks(ctx, privateTarget.entityId)).toEqual([]);
  expect(await edges("bob", sharedTarget.entityId, "referenced_by_extension")).toEqual([
    task.entityId,
  ]);
  expect(await extensionBacklinks(bob, sharedTarget.entityId)).toEqual([
    { ...record, fieldId: shared.id },
  ]);

  await repos.tasks.move(task.entityId, destination.entityId, source.entityId, null);
  expect(await edges("alice", task.entityId, "extension_reference")).toContain(
    privateTarget.entityId,
  );
  expect(await edges("alice", privateTarget.entityId, "referenced_by_extension")).toEqual([
    task.entityId,
  ]);
  expect(await extensionBacklinks(ctx, privateTarget.entityId)).toEqual([
    { ...record, fieldId: local.id },
  ]);
  expect(await extensionBacklinks(bob, privateTarget.entityId)).toEqual([]);
});

test("real related() follows extension cells once in both directions and rechecks grants and apps", async () => {
  await f.verifyEmails();
  const ctx = context();
  const company = await recordFixtures.company(ctx);
  const project = await recordFixtures.project(ctx);
  const first = field("project");
  const second = field("project");
  const inverse = field("company");
  for (const [objectKey, fields] of [
    ["company", [first, second]],
    ["project", [inverse]],
  ] as const) {
    await provisionExtensionFields(ctx, {
      objectKey,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [...fields],
    });
  }
  await patchObjectExtensions(ctx, {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [first.id]: [project.entityId], [second.id]: [project.entityId] },
  });
  await patchObjectExtensions(ctx, {
    objectKey: "project",
    entityId: project.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [inverse.id]: [company.entityId] },
  });
  const edges = async (userId: string, entityId: string) => {
    const result = await f.context(userId).related(entityId);
    return result
      .structure!.items.filter(
        (item) =>
          item.relation === "extension_reference" || item.relation === "referenced_by_extension",
      )
      .map((item) => ({ entityId: item.entityId, relation: item.relation }))
      .sort((a, b) => a.relation.localeCompare(b.relation));
  };
  const expected = (entityId: string) => [
    { entityId, relation: "extension_reference" },
    { entityId, relation: "referenced_by_extension" },
  ];
  expect(await edges("alice", company.entityId)).toEqual(expected(project.entityId));
  expect(await edges("alice", project.entityId)).toEqual(expected(company.entityId));
  expect((await f.context().related(company.entityId)).links!.items).toEqual([]);
  expect(await edges("bob", company.entityId)).toEqual([]);
  expect(await rejection(edges("bob", project.entityId))).toBeInstanceOf(AccessDeniedError);

  await f.forActor(f.alice).projects.share(project.entityId, f.bob, "view");
  expect(await edges("bob", company.entityId)).toEqual(expected(project.entityId));
  expect(await edges("bob", project.entityId)).toEqual(expected(company.entityId));
  await f.forActor(f.alice).projects.revoke(project.entityId, f.bob);
  expect(await edges("bob", company.entityId)).toEqual([]);

  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "tasks"));
  expect(await edges("alice", company.entityId)).toEqual([]);
  expect(await rejection(edges("alice", project.entityId))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(f.context("outsider", f.orgB).related(company.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
});
