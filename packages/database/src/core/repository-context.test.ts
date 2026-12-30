import { AccessDeniedError, ValidationError } from "../errors";
import { agentIdentity } from "../testing/agent-work/agents";
import { setupDatabase } from "../testing/database/database";
import { rejection } from "../testing/rejection";
import { actors } from "./actors/schema";
import { userAgents } from "./actors/user-agents.schema";
import { entities } from "./entities/schema";
import { entityGrants } from "./permissions/schema";
import { RepositoryContext } from "./repository-context";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();

test("active actor batches accept repeated people and agents but deny any unavailable actor", async () => {
  const { actor, agentId } = await agentIdentity(f);
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const ids = [f.bob, actor.entityId, f.bob];
  await context.requireActiveActors(ids);
  expect(await rejection(context.requireActiveActors([...ids, f.outsider]))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, agentId));
  expect(await rejection(context.requireActiveActors(ids))).toBeInstanceOf(AccessDeniedError);
});

test("actor filtering keeps only grants at or above the requested level", async () => {
  const owner = f.forActor(f.alice);
  const project = await owner.projects.create({ name: "Shared" });
  await owner.projects.share(project.entityId, f.bob, "view");
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const candidates = [f.alice, f.bob, f.outsider];
  expect(await context.actorsWithAccess(candidates, project.entityId, "view")).toEqual(
    new Set([f.alice, f.bob]),
  );
  expect(await context.actorsWithAccess(candidates, project.entityId, "comment")).toEqual(
    new Set([f.alice]),
  );
});

test("an agent needs its own Tasks switch as well as its owner's project grant", async () => {
  const { agentId, actor } = await agentIdentity(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Shared" });
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const eligible = () =>
    context.actorsWithAccess([f.alice, actor.entityId], project.entityId, "edit");
  expect(await eligible()).toEqual(new Set([f.alice, actor.entityId]));
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tasks"] })
    .where(eq(userAgents.id, agentId));
  expect(await eligible()).toEqual(new Set([f.alice]));
});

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
    ["contact", root.entityId],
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

test("an explicit read context reads records but cannot create them, also inside a transaction", async () => {
  const project = await f.forActor(f.alice).projects.create({ name: "Readable" });
  const context = RepositoryContext.forRead(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  expect((await context.requireAccess(project.entityId, "view")).entity.entityId).toBe(
    project.entityId,
  );
  const before = await f.db.select({ id: entities.entityId }).from(entities);
  for (const create of [
    () => context.createEntity("project"),
    () => context.transaction((tx) => tx.createEntity("project")),
  ]) {
    expect((await rejection(create())).message).toBe(
      "A read context cannot perform repository writes.",
    );
  }
  expect(await f.db.select({ id: entities.entityId }).from(entities)).toEqual(before);
});
