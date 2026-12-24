import { realtimeKeys } from "@substrate/contracts/realtime";

import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { member } from "../../core/organizations/schema";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext, type PermissionLevel } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { ActorRepositories } from "../../repositories";
import { insertAgentActor } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { queryProjects } from "./queries";
import { workspaceProjects } from "./schema";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();

test("public project DTOs omit private task configuration storage", async () => {
  const projects = workspaceProjects(f.orgA);
  const alice = f.forActor(f.alice);
  const created = await alice.projects.create({ name: "Public project" });
  const task = await alice.tasks.create({ projectEntityId: created.entityId, title: "Task" });
  const configuration = { layouts: [], layoutByVariant: {}, positions: {} };
  await f.db
    .update(projects)
    .set({ taskConfiguration: configuration, taskConfigurationRevision: 7 })
    .where(eq(projects.entityId, created.entityId));
  const updated = await alice.projects.update(created.entityId, {
    name: "Updated project",
    description: "Public description",
  });
  const results = [
    created,
    updated,
    await alice.projects.get(created.entityId),
    ...(await alice.projects.list()),
    (await alice.projects.getDetail(created.entityId)).project,
    (await alice.projects.getWithTaskCounts(created.entityId)).project,
    (await alice.projects.getTaskInspector(created.entityId, task.entityId)).project,
  ];
  for (const result of results) {
    expect(result).not.toHaveProperty("extensionVersion");
    expect(result).not.toHaveProperty("taskConfiguration");
    expect(result).not.toHaveProperty("taskConfigurationRevision");
  }
  expect(
    await f.db
      .select({
        configuration: projects.taskConfiguration,
        revision: projects.taskConfigurationRevision,
      })
      .from(projects)
      .where(eq(projects.entityId, created.entityId)),
  ).toEqual([{ configuration, revision: 7 }]);
});

test("projects whitelist fields and reject blank names without orphan entities", async () => {
  const alice = f.forActor(f.alice);
  const input = {
    name: "  Launch  ",
    organizationId: f.orgB,
    entityId: f.outsider,
    entityType: "task",
  };
  const project = await alice.projects.create(input);
  expect(project).toMatchObject({ organizationId: f.orgA, entityType: "project", name: "Launch" });
  expect(project.entityId).not.toBe(f.outsider);
  const before = await f.db.select().from(entities);
  expect(await rejection(alice.projects.create({ name: " " }))).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(entities)).toHaveLength(before.length);
  const update = {
    name: "Renamed",
    description: "New scope",
    organizationId: f.orgB,
    entityId: f.outsider,
  };
  expect(await alice.projects.update(project.entityId, update)).toMatchObject({
    entityId: project.entityId,
    organizationId: f.orgA,
    name: "Renamed",
    description: "New scope",
  });
});

test("project editors can update projects but viewers and organization admins have no implicit edit access", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const project = await alice.projects.create({ name: "Private" });
  expect(await rejection(bob.projects.get(project.entityId))).toBeInstanceOf(AccessDeniedError);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    await rejection(
      bob.projects.update(project.entityId, { name: "Not allowed", description: "" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(
    await bob.projects.update(project.entityId, { name: "Renamed", description: "Review" }),
  ).toMatchObject({ name: "Renamed", description: "Review" });
  expect(
    (await bob.projects.getDetail(project.entityId)).actors.map((actor) => actor.entityId).sort(),
  ).toEqual([f.alice, f.bob].sort());
});

test("project references enforce entity type and organization alignment", async () => {
  const projects = workspaceProjects(f.orgA);
  expect(
    await rejection(
      f.db.insert(projects).values({ entityId: f.alice, organizationId: f.orgA }).execute(),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
  const project = await f.forActor(f.alice).projects.create({ name: "Private" });
  expect(
    await rejection(
      f.db
        .update(projects)
        .set({ organizationId: f.orgB })
        .where(eq(projects.entityId, project.entityId))
        .execute(),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
  await f
    .forActor(f.alice)
    .permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await f.forActor(f.outsider, f.orgB).projects.list()).toEqual([]);
  expect(
    await f.db.select().from(projects).where(eq(projects.entityId, project.entityId)),
  ).toHaveLength(1);
});

test("project sharing claims the project once and keeps grant rules", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Child" });
  const account = await recordFixtures.file_folder(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const { db, queries } = recordQueries();
  const repos = new ActorRepositories(db, { organizationId: f.orgA, actorEntityId: f.alice });
  const shared = await repos.transaction((tx) =>
    tx.projects.share(project.entityId, f.bob, "edit"),
  );
  // The activity event and recipient-checked Inbox insert add two writes.
  expect(queries.length).toBeLessThanOrEqual(8);
  expect(shared.hints).toEqual(
    expect.arrayContaining([
      { audience: realtimeKeys.actor(f.orgA, f.bob), domain: "access" },
      {
        audience: realtimeKeys.entity(f.orgA, project.entityId),
        domain: "tasks",
        projectId: project.entityId,
      },
    ]),
  );
  expect(await f.accessLevel(f.bob, project.entityId)).toBe("edit");

  for (const id of [task.entityId, account.entityId])
    expect(await rejection(alice.projects.share(id, f.bob, "view"))).toBeInstanceOf(
      AccessDeniedError,
    );
  expect(
    await f.db
      .select()
      .from(entityGrants)
      .where(inArray(entityGrants.entityId, [task.entityId, account.entityId])),
  ).toEqual([
    expect.objectContaining({ entityId: account.entityId, actorEntityId: f.alice, level: "owner" }),
  ]);
  // SAFETY: Deliberately invalid input from an untyped caller.
  const unknown = "admin" as PermissionLevel;
  expect(() => alice.projects.share(project.entityId, f.bob, unknown)).toThrow(
    "Unknown permission level",
  );
  const [definition] = await f.db
    .insert(userAgents)
    .values({
      userId: "bob",
      organizationId: f.orgA,
      name: "Helper",
      instructions: "Help",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  const agent = await insertAgentActor(f.db, {
    userAgentId: definition!.id,
    organizationId: f.orgA,
  });
  expect(
    await rejection(alice.projects.share(project.entityId, agent.entityId, "view")),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(alice.projects.share(project.entityId, f.outsider, "view")),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(f.forActor(f.bob).projects.share(project.entityId, f.bob, "owner")),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(alice.projects.share(project.entityId, f.alice, "view"))).toMatchObject({
    message: expect.stringContaining("last owner"),
  });
  const abort = new Error("Abort sharing");
  expect(
    await rejection(
      alice.transaction(async (tx) => {
        await tx.projects.share(project.entityId, f.bob, "owner");
        throw abort;
      }),
    ),
  ).toBe(abort);
  expect(await f.accessLevel(f.bob, project.entityId)).toBe("edit");
});

test("project revocation keeps assignments, claims once, and protects the last owner", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Assigned" });
  await alice.projects.share(project.entityId, f.bob, "view");
  await alice.tasks.update(task.entityId, { assigneeActorEntityId: f.bob });
  expect(await rejection(alice.projects.revoke(project.entityId, f.bob))).toBeInstanceOf(
    ValidationError,
  );
  expect((await alice.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
  expect(await f.accessLevel(f.bob, project.entityId)).toBe("view");
  expect(
    await rejection(f.forActor(f.bob).projects.revoke(project.entityId, f.alice)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(alice.projects.revoke(task.entityId, f.bob))).toBeInstanceOf(
    AccessDeniedError,
  );
  await alice.tasks.update(task.entityId, { assigneeActorEntityId: null });

  const { db, queries } = recordQueries();
  const repos = new ActorRepositories(db, { organizationId: f.orgA, actorEntityId: f.alice });
  const revoked = await repos.transaction((tx) => tx.projects.revoke(project.entityId, f.bob));
  // Revocation also records activity and a safe Inbox notice.
  expect(queries.length).toBeLessThanOrEqual(8);
  expect(revoked.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "access",
  });
  expect(await rejection(f.forActor(f.bob).projects.get(project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  queries.length = 0;
  const missing = await repos.transaction((tx) => tx.projects.revoke(project.entityId, f.bob));
  expect(queries.filter((query) => /^(insert|update|delete)\b/i.test(query))).toEqual([
    expect.stringContaining('"access_version"'),
  ]);
  expect(missing.hints).toEqual([]);
  expect(await rejection(alice.projects.revoke(project.entityId, f.alice))).toMatchObject({
    message: expect.stringContaining("last owner"),
  });
});

test("an uninvited admin cannot revoke another member's project access", async () => {
  await f.db.insert(user).values({ id: "carol", name: "Carol", email: "carol@example.com" });
  await f.db
    .insert(member)
    .values({ id: "carol-a", userId: "carol", organizationId: f.orgA, role: "member" });
  const carol = await ensureHumanActor(f.db, { organizationId: f.orgA, userId: "carol" });
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Bob's" });
  await bob.projects.share(project.entityId, carol.entityId, "edit");
  const grants = () =>
    f.db.select().from(entityGrants).where(eq(entityGrants.entityId, project.entityId));
  const before = await grants();
  expect(before.map((grant) => grant.actorEntityId)).not.toContain(f.alice);
  expect(
    await rejection(f.forActor(f.alice).projects.revoke(project.entityId, carol.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await grants()).toEqual(before);
  expect(await f.db.select().from(member).where(eq(member.id, "alice-a"))).toEqual([
    expect.objectContaining({ role: "owner" }),
  ]);
});

test("concurrent project owners cannot remove each other and leave no owner", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Owned" });
  await alice.projects.share(project.entityId, f.bob, "owner");
  const results = await Promise.allSettled([
    alice.projects.revoke(project.entityId, f.bob),
    f.forActor(f.bob).projects.revoke(project.entityId, f.alice),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(
    await f.db.select().from(entityGrants).where(eq(entityGrants.entityId, project.entityId)),
  ).toEqual([expect.objectContaining({ level: "owner" })]);
});

test("project lists page readable projects by name", async () => {
  const bob = f.forActor(f.bob);
  const beta = await bob.projects.create({ name: "Beta" });
  const alpha = await bob.projects.create({ name: "Alpha" });
  await f.forActor(f.alice).projects.create({ name: "Alice only" });
  const context = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob });
  expect(await bob.projects.list()).toEqual([alpha, beta]);
  expect(await queryProjects(context, { offset: 1, limit: 1 })).toEqual([beta]);
  expect(await queryProjects(context, { offset: 2, limit: 1 })).toEqual([]);
});
