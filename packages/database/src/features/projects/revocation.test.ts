import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { agentWorkItems } from "../agent-work/queue/work-items.schema";
import { projectRepository } from "./repository";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

for (const level of ["view", "edit"] as const)
  test(`inherited ${level} access preserves archived human and agent assignments even with cleanup requested`, async () => {
    const owner = f.forActor(f.alice);
    const member = f.forActor(f.bob);
    const agent = await ownedAgent(f, "bob");
    const { entityId: id } = await owner.projects.create({
      name: "Shared",
      audience: `workspace_${level}`,
    });
    await owner.projects.share(id, f.bob, "owner");
    const active = await member.tasks.create({
      projectEntityId: id,
      title: "Active assignment",
      assigneeActorEntityId: agent.actorId,
    });
    const tasks = [];
    for (const assigneeActorEntityId of [f.bob, agent.actorId]) {
      const task = await member.tasks.create({
        projectEntityId: id,
        title: "Keep assigned",
        assigneeActorEntityId,
      });
      await owner.tasks.setArchived(task.entityId, true);
      tasks.push(task);
    }
    const plan = await owner.projects.previewRevocation(id, f.bob);
    expect(plan).toMatchObject({ remainingLevel: level, assignedTasks: 0, archivedTasks: 0 });
    await owner.projects.revoke(id, f.bob, {
      expectedAccessVersion: plan.accessVersion,
      unassignTasks: true,
      expectedArchivedTasks: 2,
    });
    expect(await f.accessLevel(f.bob, id)).toBe(level);
    expect((await member.tasks.get(active.entityId)).assigneeActorEntityId).toBe(agent.actorId);
    const self = await owner.projects.previewRevocation(id, f.alice);
    expect(
      await rejection(
        owner.projects.revoke(id, f.alice, { expectedAccessVersion: self.accessVersion }),
      ),
    ).toMatchObject({ message: expect.stringContaining("last owner") });
    expect(await f.accessLevel(f.alice, id)).toBe("owner");
    for (const task of tasks) {
      expect((await member.activity.list(task.entityId)).items[0]?.action).toBe("archived");
      await owner.tasks.setArchived(task.entityId, false);
      expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBe(
        task.assigneeActorEntityId,
      );
    }
  });

async function setup() {
  const owner = f.forActor(f.alice);
  const member = f.forActor(f.bob);
  const { entityId: id } = await owner.projects.create({ name: "Private" });
  await owner.projects.share(id, f.bob, "edit");
  const create = (assigneeActorEntityId: string | null) =>
    owner.tasks.create({ projectEntityId: id, title: "Work", assigneeActorEntityId });
  const task = await create(f.bob);
  const preview = () => owner.projects.previewRevocation(id, f.bob);
  const confirm = (expectedAccessVersion: number) =>
    owner.projects.revoke(id, f.bob, { expectedAccessVersion, unassignTasks: true });
  return { owner, member, id, task, create, preview, confirm };
}

test("disabled Tasks access blocks grant removal without clearing assignments", async () => {
  const { member, id, task, preview, confirm } = await setup();
  const plan = await preview();
  const agent = await ownedAgent(f);
  const restricted = projectRepository(
    new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: agent.actorId,
      disabledApps: ["tasks"],
    }),
  );
  expect(await rejection(restricted.previewRevocation(id, f.bob))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(restricted.revoke(id, f.bob))).toBeInstanceOf(AppDisabledError);
  const enableTasks = (enabled: boolean) =>
    f.db
      .update(organizationApps)
      .set({ enabled })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  await enableTasks(false);
  expect(await rejection(preview())).toBeInstanceOf(AppDisabledError);
  expect(await rejection(confirm(plan.accessVersion))).toBeInstanceOf(AppDisabledError);
  await enableTasks(true);
  expect(await preview()).toEqual(plan);
  expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
});

test("a disabled owner cannot use a previously reviewed revocation", async () => {
  const { member, task, preview, confirm } = await setup();
  const plan = await preview();
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.alice));
  expect(await rejection(confirm(plan.accessVersion))).toBeInstanceOf(AccessDeniedError);
  expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
});

test("confirmed removal clears only the member's and their agents' live project assignments", async () => {
  const { owner, member, id, task, create, preview, confirm } = await setup();
  const agent = await ownedAgent(f, "bob");
  const agentTask = await member.tasks.create({
    projectEntityId: id,
    title: "Research",
    assigneeActorEntityId: agent.actorId,
  });
  const other = await create((await ownedAgent(f, "alice", "Other")).actorId);
  const deleted = await create(f.bob);
  await owner.tasks.delete(deleted.entityId, id);
  const elsewhere = await member.projects.create({ name: "Elsewhere" });
  const kept = await member.tasks.create({
    projectEntityId: elsewhere.entityId,
    title: "Keep",
    assigneeActorEntityId: agent.actorId,
  });
  expect(await rejection(member.projects.previewRevocation(id, f.bob))).toBeInstanceOf(
    AccessDeniedError,
  );
  const plan = await preview();
  expect(plan).toMatchObject({ assignedTasks: 2, archivedTasks: 0, remainingLevel: null });
  expect(await rejection(owner.projects.revoke(id, f.bob))).toBeInstanceOf(ValidationError);
  await confirm(plan.accessVersion);
  expect(await rejection(member.projects.get(id))).toBeInstanceOf(AccessDeniedError);
  const work = await f.db
    .select()
    .from(agentWorkItems)
    .where(eq(agentWorkItems.userAgentId, agent.agentId));
  expect(work).toContainEqual(
    expect.objectContaining({
      sourceRef: expect.objectContaining({ entityId: agentTask.entityId }),
      reason: "task_ended",
    }),
  );
  for (const item of [task, agentTask]) {
    expect((await owner.tasks.get(item.entityId)).assigneeActorEntityId).toBeNull();
    expect((await owner.activity.list(item.entityId)).items[0]?.action).toBe("assignee_changed");
  }
  expect((await owner.tasks.get(other.entityId)).assigneeActorEntityId).toBe(
    other.assigneeActorEntityId,
  );
  expect((await member.tasks.get(kept.entityId)).assigneeActorEntityId).toBe(agent.actorId);
  const [row] = await f.db.select().from(entities).where(eq(entities.entityId, deleted.entityId));
  expect(row?.responsibleActorEntityId).toBe(f.bob);
});

test("revocation, assignment activity and realtime effects commit together", async () => {
  const { owner, member, id, task, preview } = await setup();
  const options = {
    expectedAccessVersion: (await preview()).accessVersion,
    unassignTasks: true,
  } as const;
  const abort = new Error("Roll back removal");
  expect(
    await rejection(
      owner.transaction(async (tx) => {
        await tx.projects.revoke(id, f.bob, options);
        expect((await tx.tasks.get(task.entityId)).assigneeActorEntityId).toBeNull();
        throw abort;
      }),
    ),
  ).toBe(abort);
  expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
  expect(
    (await member.activity.list(task.entityId)).items.map((item) => item.action),
  ).not.toContain("assignee_changed");
  const committed = await owner.transaction((tx) => tx.projects.revoke(id, f.bob, options));
  expect(committed.hints).toContainEqual({
    domain: "access",
    audience: realtimeKeys.actor(f.orgA, f.bob),
  });
  expect(committed.hints).toContainEqual(
    expect.objectContaining({ domain: "tasks", projectId: id }),
  );
});

test("confirmed access cleanup preserves archived tasks and restoration keeps them unassigned", async () => {
  const { owner, member, id, task, create, preview, confirm } = await setup();
  const archived = await create(f.bob);
  const agent = await ownedAgent(f, "bob");
  const delegated = await member.tasks.create({
    projectEntityId: id,
    title: "Delegated",
    assigneeActorEntityId: agent.actorId,
  });
  const stale = await preview();
  await owner.tasks.setArchived(archived.entityId, true);
  await member.tasks.setArchived(delegated.entityId, true);
  const header = async (entityId: string) => {
    const [row] = await f.db
      .select({
        archivedAt: entities.archivedAt,
        archivedBy: entities.archivedByActorEntityId,
      })
      .from(entities)
      .where(eq(entities.entityId, entityId));
    return row!;
  };
  const before = await header(delegated.entityId);
  expect(before).toMatchObject({ archivedAt: expect.any(Date), archivedBy: f.bob });
  const plan = await preview();
  expect(plan).toMatchObject({ assignedTasks: 3, archivedTasks: 2 });
  expect(await rejection(owner.projects.revoke(id, f.bob))).toBeInstanceOf(ValidationError);
  expect(await rejection(confirm(stale.accessVersion))).toBeInstanceOf(ConflictError);
  expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
  expect((await member.tasks.get(archived.entityId)).assigneeActorEntityId).toBe(f.bob);
  expect((await owner.activity.list(id)).items.map((item) => item.action)).not.toContain(
    "unshared",
  );
  await owner.projects.revoke(id, f.bob, {
    expectedAccessVersion: plan.accessVersion,
    unassignTasks: true,
    expectedArchivedTasks: plan.archivedTasks,
  });
  expect(await rejection(member.projects.get(id))).toBeInstanceOf(AccessDeniedError);
  expect(await header(delegated.entityId)).toEqual(before);
  for (const item of [archived, delegated]) {
    expect((await owner.tasks.get(item.entityId)).assigneeActorEntityId).toBeNull();
    expect((await owner.activity.list(item.entityId)).items.map((event) => event.action)).toEqual([
      "assignee_changed",
      "archived",
      "created",
    ]);
    expect(
      await rejection(owner.tasks.update(item.entityId, { assigneeActorEntityId: f.alice })),
    ).toBeInstanceOf(ValidationError);
    await owner.tasks.setArchived(item.entityId, false);
    expect(await owner.tasks.get(item.entityId)).toMatchObject({
      title: item.title,
      assigneeActorEntityId: null,
    });
  }
});

test("an archived project cannot be changed through assignment cleanup", async () => {
  const { owner, id, preview, confirm } = await setup();
  const plan = await preview();
  await owner.projects.archive(id);
  expect(await rejection(preview())).toBeInstanceOf(ValidationError);
  expect(await rejection(confirm(plan.accessVersion))).toBeInstanceOf(ValidationError);
});

test("a stale confirmation cannot remove a new grant, a reassignment or the last owner", async () => {
  const { owner, member, id, task, preview, confirm } = await setup();
  const plan = await preview();
  await owner.projects.share(id, f.bob, "owner");
  expect(await rejection(confirm(plan.accessVersion))).toBeInstanceOf(ConflictError);
  const refreshed = await preview();
  await owner.tasks.update(task.entityId, { assigneeActorEntityId: f.alice });
  expect(await rejection(confirm(refreshed.accessVersion))).toBeInstanceOf(ConflictError);
  expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.alice);
  await member.projects.revoke(id, f.bob);
  const self = await owner.projects.previewRevocation(id, f.alice);
  expect(
    await rejection(
      owner.projects.revoke(id, f.alice, {
        expectedAccessVersion: self.accessVersion,
        unassignTasks: true,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await owner.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.alice);
});

test("clearing an assignment invalidates an earlier removal preview", async () => {
  const { owner, member, task, preview, confirm } = await setup();
  const plan = await preview();
  await owner.tasks.update(task.entityId, { assigneeActorEntityId: null });
  expect(await rejection(confirm(plan.accessVersion))).toBeInstanceOf(ConflictError);
  expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBeNull();
});

test("assignment racing confirmed removal either invalidates the preview or loses access", async () => {
  const { owner, member, task, create, preview, confirm } = await setup();
  const next = await create(null);
  const plan = await preview();
  const [removed, assigned] = await Promise.allSettled([
    confirm(plan.accessVersion),
    owner.tasks.update(next.entityId, { assigneeActorEntityId: f.bob }),
  ]);
  if (removed.status === "fulfilled") {
    expect(assigned.status).toBe("rejected");
    expect((await owner.tasks.get(next.entityId)).assigneeActorEntityId).toBeNull();
    expect((await owner.tasks.get(task.entityId)).assigneeActorEntityId).toBeNull();
  } else {
    expect(removed.reason).toBeInstanceOf(ConflictError);
    expect((await member.tasks.get(next.entityId)).assigneeActorEntityId).toBe(f.bob);
    expect((await member.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
  }
});
