import { AccessDeniedError, ValidationError } from "../errors";
import { setupDatabase } from "../testing/database/database";
import { rejection } from "../testing/rejection";
import { actors } from "./actors/schema";
import { entities } from "./entities/schema";
import { entityGrants } from "./permissions/schema";
import { RepositoryContext } from "./repository-context";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();

test("a root is its own owned container, and children share the root's container without grants", async () => {
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const root = await context.createEntity("project");
  const [child, sibling] = await context.transaction(async (tx) => {
    const parent = await tx.requireAccess(root.entityId, "edit");
    return [await tx.createChildEntity("task", parent), await tx.createChildEntity("task", parent)];
  });
  expect(root.accessEntityId).toBe(root.entityId);
  expect(child.accessEntityId).toBe(root.entityId);
  expect(sibling.accessEntityId).toBe(root.entityId);
  const grants = await f.db
    .select({
      entityId: entityGrants.entityId,
      actorEntityId: entityGrants.actorEntityId,
      level: entityGrants.level,
    })
    .from(entityGrants)
    .where(inArray(entityGrants.entityId, [root.entityId, child.entityId, sibling.entityId]));
  expect(grants).toEqual([{ entityId: root.entityId, actorEntityId: f.alice, level: "owner" }]);
});

test("a child needs the parent type its rule names", async () => {
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const root = await context.createEntity("project");
  const task = await context.transaction(async (tx) =>
    tx.createChildEntity("task", await tx.requireAccess(root.entityId, "edit")),
  );
  const created = async () => (await f.db.select({ id: entities.entityId }).from(entities)).length;
  const before = await created();
  for (const [type, parentId] of [
    ["task", task.entityId],
    ["contact_interaction", root.entityId],
    ["project", root.entityId],
  ] as const)
    expect(
      await rejection(
        context.transaction(async (tx) =>
          tx.createChildEntity(type, await tx.requireAccess(parentId, "edit")),
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  expect(await created()).toBe(before);
});

test("a context outside a session lists and opens nothing once its actor is disabled", async () => {
  const bob = f.forActor(f.bob);
  const project = await f.forActor(f.alice).projects.create({ name: "Shared" });
  await f.forActor(f.alice).projects.share(project.entityId, f.bob, "view");
  const contact = await bob.contacts.createContact({ displayName: "Lead" });
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob });
  expect(await bob.projects.list()).toHaveLength(1);
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
  expect(await bob.projects.list()).toEqual([]);
  expect(await bob.contacts.listContacts()).toEqual([]);
  expect(await rejection(context.requireAccess(project.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(context.requireAccess(contact.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
});
