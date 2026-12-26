import { columnDefinition } from "@substrate/contracts/objects/fields";

import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { member } from "../../core/organizations/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { readFieldAvailability } from "./availability-read";
import { provisionExtensionFields } from "./extensions/catalog";
import { changeObjectFieldAvailability } from "./field-availability";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId: string, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { actorEntityId, organizationId });

test("task availability combines workspace fields with only the authorized project's fields", async () => {
  const alice = f.forActor(f.alice);
  const a = await alice.projects.create({ name: "A" });
  const b = await alice.projects.create({ name: "B" });
  const add = async (owner: string, expectedSchemaVersion: number) => {
    const id = crypto.randomUUID();
    await provisionExtensionFields(context(f.alice), {
      objectKey: "task",
      owner,
      expectedSchemaVersion,
      fields: [columnDefinition.parse({ id, type: "text", name: "Private label" })],
    });
    return id;
  };
  const shared = await add("workspace", 0);
  const first = await add(`project-task:${a.entityId}`, 1);
  const second = await add(`project-task:${b.entityId}`, 2);
  const read = (ctx: RepositoryContext, projectEntityId?: string) =>
    readFieldAvailability(ctx, { objectKey: "task", projectEntityId });
  const bob = context(f.bob);
  const outsider = context(f.outsider, f.orgB);
  expect(await rejection(read(bob, a.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(read(outsider, a.entityId))).toBeInstanceOf(AccessDeniedError);
  expect((await read(outsider)).fields.map(({ id }) => id)).not.toContain(shared);
  await alice.permissions.grant({ entityId: a.entityId, actorEntityId: f.bob, level: "view" });
  const global = await read(bob);
  expect(global.fields.map(({ id }) => id)).not.toContain(first);
  const scoped = await read(bob, a.entityId);
  expect(scoped.schemaVersion).toBe(3);
  for (const id of [shared, first])
    expect(scoped.fields).toContainEqual({ id, operations: ["read", "write", "filter", "sort"] });
  expect(scoped.lookupFields).toContainEqual({ id: first, label: "Private label" });
  expect(scoped.lookupFields?.map(({ id }) => id)).not.toContain(second);
  expect(scoped.lookupFields?.map(({ id }) => id)).not.toContain("assigneeActorEntityId");
  expect(scoped.fields.map(({ id }) => id)).not.toContain(second);
  expect(await rejection(read(bob, b.entityId))).toBeInstanceOf(AccessDeniedError);

  const target = { objectKey: "task", projectEntityId: a.entityId, fieldId: first } as const;
  await changeObjectFieldAvailability(context(f.alice), {
    ...target,
    action: "retire",
    expectedSchemaVersion: 3,
  });
  const retired = await read(bob, a.entityId);
  expect(retired.schemaVersion).toBe(4);
  expect(retired.fields).toEqual(global.fields);
  expect(retired.lookupFields?.map(({ id }) => id)).not.toContain(first);
  await changeObjectFieldAvailability(context(f.alice), {
    ...target,
    action: "restore",
    expectedSchemaVersion: 4,
  });
  expect(await read(bob, a.entityId)).toEqual({ ...scoped, schemaVersion: 5 });
  expect((await read(bob)).fields).toEqual(global.fields);
});

test("workspace audience loses scoped field access immediately on membership revocation", async () => {
  const project = await f
    .forActor(f.alice)
    .projects.create({ name: "Shared", audience: "workspace_view" });
  const bob = context(f.bob);
  const read = () =>
    readFieldAvailability(bob, { objectKey: "task", projectEntityId: project.entityId });
  expect((await read()).fields.map(({ id }) => id)).toContain("title");
  await f.db.delete(member).where(eq(member.id, "bob-a"));
  expect(await rejection(read())).toBeInstanceOf(AccessDeniedError);
});

test("native field retirement is scoped to the active workspace for each supported object", async () => {
  for (const [objectKey, fieldId] of [
    ["task", "priority"],
    ["project", "description"],
    ["contact", "notes"],
    ["company", "website"],
  ] as const) {
    await changeObjectFieldAvailability(context(f.alice), {
      objectKey,
      fieldId,
      action: "retire",
      expectedSchemaVersion: 0,
    });
    const local = await readFieldAvailability(context(f.bob), { objectKey });
    const other = await readFieldAvailability(context(f.outsider, f.orgB), { objectKey });
    expect(local.schemaVersion).toBe(1);
    expect(local.fields.map(({ id }) => id)).not.toContain(fieldId);
    expect(other.fields.map(({ id }) => id)).toContain(fieldId);
    expect(local.lookupFields?.map(({ id }) => id)).not.toContain(fieldId);
    expect(other.lookupFields?.map(({ id }) => id)).toContain(fieldId);
  }
});

test("availability honors app and actor status and keeps protected operations read-only", async () => {
  const ctx = context(f.bob);
  const contact = await readFieldAvailability(ctx, { objectKey: "contact" });
  expect(contact.fields).toContainEqual({
    id: "displayName",
    operations: ["read", "write", "filter", "sort"],
  });
  await f.db.update(organizationApps).set({ enabled: false });
  expect(await rejection(readFieldAvailability(ctx, { objectKey: "project" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await readFieldAvailability(ctx, { objectKey: "company" })).fields).toContainEqual({
    id: "name",
    operations: ["read", "write", "filter", "sort"],
  });
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
  expect(await rejection(readFieldAvailability(ctx, { objectKey: "contact" }))).toBeInstanceOf(
    AccessDeniedError,
  );
});
