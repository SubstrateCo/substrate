import { AccessDeniedError, ValidationError } from "../../errors";
import { agentIdentity } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entities } from "../entities/schema";
import { member } from "../organizations/schema";
import { RepositoryContext } from "../repository-context";
import { entityGrants } from "./schema";
import { entityAccessLevel, readableCondition, readableJoinedEntity } from "./visibility";
import { expect, test } from "bun:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

const f = setupDatabase();

const context = (actorEntityId: string, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });

async function promote(userId: string, role: string) {
  await f.db.update(member).set({ role }).where(eq(member.userId, userId));
}

test("an agent follows its owner's live admin role only for operations that allow agents", async () => {
  const { actor } = await agentIdentity(f);
  const agent = context(actor.entityId);
  const human = context(f.alice);
  await promote("alice", "member,admin");
  expect(await human.isOrganizationAdmin({ human: true })).toBe(true);
  expect(await agent.isOrganizationAdmin()).toBe(true);
  expect(await rejection(agent.requireOrganizationAdmin({ human: true }))).toBeInstanceOf(
    AccessDeniedError,
  );
  await promote("alice", "member");
  expect(await human.isOrganizationAdmin({ human: true })).toBe(false);
  expect(await agent.isOrganizationAdmin()).toBe(false);
});

test("organization roles do not grant access to unshared records", async () => {
  const project = await f.forActor(f.bob).projects.create({ name: "Bob's project" });
  expect(
    await rejection(context(f.outsider, f.orgB).requireAccess(project.entityId, "view")),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(context(f.alice).requireAccess(project.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
  await promote("alice", "member");
  expect(await rejection(context(f.alice).requireAccess(project.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
  await promote("alice", "member,admin");
  expect(await rejection(context(f.alice).requireAccess(project.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("every member edits an organization's contacts without grants, and outsiders cannot read them", async () => {
  const contact = await f.forActor(f.alice).contacts.create({ displayName: "Shared" });
  const bob = f.forActor(f.bob);
  expect((await bob.contacts.get(contact.entityId)).displayName).toBe("Shared");
  expect((await bob.contacts.update(contact.entityId, { displayName: "Edited" })).displayName).toBe(
    "Edited",
  );
  expect(
    await rejection(f.forActor(f.outsider, f.orgB).contacts.get(contact.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      f.forActor(f.alice).permissions.grant({
        entityId: contact.entityId,
        actorEntityId: f.bob,
        level: "view",
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.accessLevel(f.bob, contact.entityId)).toBe("edit");
});

test("a stored owner grant cannot elevate a member on a workspace-wide contact", async () => {
  const contact = await f.forActor(f.alice).contacts.create({ displayName: "Shared" });
  await promote("bob", "member");
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: contact.entityId,
    actorEntityId: f.bob,
    level: "owner",
  });
  const scope = { organizationId: f.orgA, actorEntityId: f.bob };
  const entityCols = alias(entities, "e");
  const containerCols = alias(entities, "c");
  for (const minimum of ["view", "comment", "edit", "owner"] as const) {
    const [seen] = await f.db.execute<{
      readable: boolean;
      typed: boolean;
      joined: boolean;
      level: string;
    }>(sql`SELECT
        ${readableCondition(scope, sql`${contact.entityId}::uuid`, minimum)} AS readable,
        ${readableCondition(scope, sql`${contact.entityId}::uuid`, minimum, "contact")} AS typed,
        ${readableJoinedEntity(scope, entityCols, containerCols, minimum)} AS joined,
        ${entityAccessLevel(scope, contact.entityId)} AS level
      FROM entities e
      JOIN entities c ON c.organization_id = e.organization_id AND c.entity_id = e.access_entity_id
      WHERE e.organization_id = ${f.orgA} AND e.entity_id = ${contact.entityId}::uuid`);
    expect(seen).toEqual({
      readable: minimum !== "owner",
      typed: minimum !== "owner",
      joined: minimum !== "owner",
      level: "edit",
    });
  }
  expect((await context(f.bob).requireAccess(contact.entityId, "edit")).level).toBe("edit");
  expect(await rejection(context(f.bob).requireAccess(contact.entityId, "owner"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("admin access is limited to the admin's organization", async () => {
  const contact = await f.forActor(f.alice).contacts.create({ displayName: "Org A" });
  expect(
    await rejection(context(f.outsider, f.orgB).requireAccess(contact.entityId, "view")),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(context(f.outsider, f.orgA).requireAccess(contact.entityId, "view")),
  ).toBeInstanceOf(AccessDeniedError);
});

test("admins do not gain owner access to other people's actor records", async () => {
  expect(await rejection(context(f.alice).requireAccess(f.bob, "owner"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("an admin's agent follows live grants, independently of role changes", async () => {
  const { actor } = await agentIdentity(f, { name: "Assistant" });
  const project = await f.forActor(f.bob).projects.create({ name: "Bob's project" });
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: project.entityId, actorEntityId: f.alice, level: "edit" });
  expect((await context(actor.entityId).requireAccess(project.entityId, "edit")).level).toBe(
    "edit",
  );
  await promote("alice", "member");
  expect((await context(actor.entityId).requireAccess(project.entityId, "edit")).level).toBe(
    "edit",
  );
  await f
    .forActor(f.bob)
    .permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect(
    await rejection(context(actor.entityId).requireAccess(project.entityId, "view")),
  ).toBeInstanceOf(AccessDeniedError);
});

test("admins inherit explicit container grants, not access from the child's own type", async () => {
  const bob = context(f.bob);
  const project = await bob.createEntity("project");
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: project.entityId, actorEntityId: f.alice, level: "owner" });
  const [inProject, inActor] = await f.db
    .insert(entities)
    .values([
      { organizationId: f.orgA, entityType: "actor", accessEntityId: project.entityId },
      { organizationId: f.orgA, entityType: "task", accessEntityId: f.bob },
    ])
    .returning();
  const alice = context(f.alice);
  expect((await alice.requireAccess(inProject!.entityId, "owner")).level).toBe("owner");
  expect(await rejection(alice.requireAccess(inActor!.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
  const readable = await f.db
    .select({ id: entities.entityId })
    .from(entities)
    .where(
      and(
        inArray(entities.entityId, [inProject!.entityId, inActor!.entityId]),
        alice.readable(entities.entityId),
      ),
    );
  expect(readable.map((row) => row.id)).toEqual([inProject!.entityId]);
});

test("readable entities include granted records regardless of organization role", async () => {
  const project = await f.forActor(f.bob).projects.create({ name: "Bob's project" });
  const ids = async () => (await f.forActor(f.alice).projects.list()).map((row) => row.entityId);
  expect(await ids()).toEqual([]);
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: project.entityId, actorEntityId: f.alice, level: "view" });
  expect(await ids()).toEqual([project.entityId]);
  await promote("alice", "member");
  expect(await ids()).toEqual([project.entityId]);
});
