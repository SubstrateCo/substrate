import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { member } from "../../core/organizations/schema";
import { entityAccessLevel, entityReaders } from "../../core/permissions/visibility";
import { RepositoryContext } from "../../core/repository-context";
import { wordPrefixQuery } from "../../core/search/matching";
import { AccessDeniedError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { connectOrganizations } from "../../testing/messaging";
import { rejection } from "../../testing/rejection";
import { searchRecords } from "../context/records/search";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("revocation previews match live access after removal and preserve workspace assignments", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const scope = { organizationId: f.orgA, actorEntityId: f.bob };
  for (const [audience, expected] of [
    ["private", null],
    ["workspace_view", "view"],
    ["workspace_edit", "edit"],
  ] as const) {
    const project = await alice.projects.create({ name: audience, audience });
    await alice.projects.share(project.entityId, f.bob, "owner");
    const task = await alice.tasks.create({
      projectEntityId: project.entityId,
      title: "Assigned",
      assigneeActorEntityId: expected ? f.bob : null,
    });
    const [preview] = await f.db.execute(sql`SELECT
      ${entityAccessLevel(scope, project.entityId, { withoutGrant: true })} AS remaining,
      ${entityAccessLevel(scope, project.entityId)} AS current_level`);
    expect(preview).toMatchObject({ remaining: expected, current_level: "owner" });
    await alice.projects.revoke(project.entityId, f.bob);
    if (expected) {
      expect(await f.accessLevel(f.bob, task.entityId)).toBe(expected);
      expect((await bob.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
    } else {
      expect(await rejection(bob.tasks.get(task.entityId))).toBeInstanceOf(AccessDeniedError);
    }
  }
});

test("project audiences reach search, tasks and discussion readers without adding grants", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const hidden = await alice.projects.create({ name: "Launch private" });
  const project = await alice.projects.create({
    name: "Launch shared",
    audience: "workspace_view",
  });
  await alice.tasks.create({ projectEntityId: hidden.entityId, title: "Launch secret" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Launch task",
    assigneeActorEntityId: f.bob,
  });
  expect((await alice.projects.getDetail(hidden.entityId)).project.audience).toBe("private");
  const detail = await bob.projects.getDetail(project.entityId);
  expect(detail.project.audience).toBe("workspace_view");
  expect(detail.level).toBe("view");
  expect(detail.members.map((x) => x.actorEntityId)).toEqual([f.alice]);
  expect(detail.actors.find((x) => x.entityId === f.bob)?.assignable).toBe(true);
  expect((await bob.projects.list()).map((p) => p.entityId)).toEqual([project.entityId]);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob });
  const results = await searchRecords(ctx, {
    types: ["project", "task"],
    query: "Launch",
    words: wordPrefixQuery("Launch"),
    match: "content",
    order: { by: "id" },
    limit: 10,
  });
  expect(results.map((r) => r.id).sort()).toEqual([project.entityId, task.entityId].sort());
  expect(await rejection(bob.tasks.update(task.entityId, { title: "Denied" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  const conversation = await alice.tasks.ensureDiscussion(task.entityId);
  expect(await rejection(f.messaging("bob").sendMessage(conversation, "Denied"))).toBeInstanceOf(
    AccessDeniedError,
  );
  await alice.projects.share(project.entityId, f.bob, "comment");
  await f.messaging("bob").sendMessage(conversation, "Allowed");
  await alice.projects.share(project.entityId, f.bob, "edit");
  await bob.tasks.update(task.entityId, { title: "Edited" });
  await alice.projects.revoke(project.entityId, f.bob);
  expect(await f.accessLevel(f.bob, task.entityId)).toBe("view");
  const readers = async () =>
    (await f.db.execute<{ entity_id: string }>(entityReaders(f.orgA, task.entityId)))
      .map((r) => r.entity_id)
      .sort();
  expect(await readers()).toEqual([f.alice, f.bob].sort());
  await f.db.delete(member).where(eq(member.id, "bob-a"));
  expect(await readers()).toEqual([f.alice]);
  expect(await rejection(bob.entities.get(task.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("a workspace editor can manage tasks and needs a direct owner grant to manage the project", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const project = await alice.projects.create({ name: "Team", audience: "workspace_edit" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Team task" });
  await bob.tasks.delete(task.entityId, project.entityId);
  expect(await alice.tasks.list(project.entityId)).toEqual([]);
  expect(await rejection(bob.projects.archive(project.entityId))).toBeInstanceOf(AccessDeniedError);
  await alice.projects.share(project.entityId, f.bob, "owner");
  await bob.projects.archive(project.entityId);
  expect((await bob.projects.getDetail(project.entityId)).level).toBe("owner");
});

test("workspace editors and their agents inherit edit, never management, even for workspace admins", async () => {
  const agent = await ownedAgent(f);
  const owner = f.forActor(f.bob);
  const project = await owner.projects.create({ name: "Shared", audience: "workspace_edit" });
  const hidden = await owner.projects.create({ name: "Hidden", audience: "private" });
  const alice = f.forActor(f.alice);
  await f.db.update(member).set({ role: "admin" }).where(eq(member.id, "alice-a"));
  await owner.projects.share(project.entityId, f.alice, "view");
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Inherited" });
  for (const actor of [f.alice, agent.actorId]) {
    const repos = f.forActor(actor);
    expect(await f.accessLevel(actor, task.entityId)).toBe("edit");
    expect(await rejection(repos.projects.getDetail(hidden.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await rejection(repos.projects.archive(project.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(
      await rejection(repos.projects.share(project.entityId, f.alice, "owner")),
    ).toBeInstanceOf(AccessDeniedError);
  }
  await connectOrganizations(f.db, f.orgA, f.orgB);
  expect(
    await rejection(f.forActor(f.outsider, f.orgB).entities.get(task.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(f.forActor(f.outsider).entities.get(task.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await owner.projects.archive(project.entityId);
  expect((await rejection(alice.tasks.update(task.entityId, { title: "Denied" }))).message).toMatch(
    /restore the project/i,
  );
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.organizationId, f.orgA));
  expect(await f.forActor(agent.actorId).projects.list("all")).toEqual([]);
  expect(await f.db.execute(entityReaders(f.orgA, task.entityId))).toHaveLength(0);
});

test("the database rejects a workspace baseline outside a project root", async () => {
  expect(
    await rejection(
      f.db
        .update(entities)
        .set({ workspaceLevel: "edit" })
        .where(eq(entities.entityId, f.alice))
        .execute(),
    ),
  ).toMatchObject({
    cause: { code: "23514", constraint_name: "entities_project_workspace_level" },
  });
});
