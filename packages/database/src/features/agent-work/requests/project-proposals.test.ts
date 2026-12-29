import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { staleProposalError } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentRequests, entities, entityGrants, member } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function proposals() {
  const fixture = await agentWorkFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const propose = (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    fixture.propose(tool, { requestId: crypto.randomUUID(), ...input }, turn);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const approve = async (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    (await work.approveProposal(await propose(tool, input))).result.outcome;
  return { ...fixture, propose, approve, work };
}

const deletedAt = async (entityId: string) =>
  (
    await f.db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(eq(entities.entityId, entityId))
  )[0]!.deletedAt;

test("an approved task deletion removes the task with its subtasks and names what it deleted", async () => {
  const { approve } = await proposals();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Parent" });
  const subtask = await repos.tasks.create({
    projectEntityId: project.entityId,
    parentTaskEntityId: task.entityId,
    title: "Child",
  });
  expect(
    await approve("delete_records", { recordType: "task", recordIds: [task.entityId] }),
  ).toEqual({
    status: "executed",
    receipt: { kind: "done", tool: "delete_records" },
    result: { deleted: true, recordType: "task", recordIds: [task.entityId] },
  });
  expect(await deletedAt(task.entityId)).not.toBeNull();
  expect(await deletedAt(subtask.entityId)).not.toBeNull();
});

test("a project is deleted through approval only once it is archived", async () => {
  const { approve, propose } = await proposals();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const input = { recordType: "project", recordIds: [project.entityId] };
  const active = await rejection(propose("delete_records", input));
  expect(active).toBeInstanceOf(ValidationError);
  expect(active.message).toBe("Archive the project first.");
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  await repos.projects.archive(project.entityId);
  expect(await approve("delete_records", input)).toMatchObject({
    status: "executed",
    receipt: { kind: "done", tool: "delete_records" },
  });
  expect(await deletedAt(project.entityId)).not.toBeNull();
});

test("deleting a project needs owner access, not edit access", async () => {
  const { propose } = await proposals();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Bob's" });
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  await bob.projects.archive(project.entityId);
  expect(
    await rejection(
      propose("delete_records", { recordType: "project", recordIds: [project.entityId] }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  expect(await deletedAt(project.entityId)).toBeNull();
});

test("a proposed project share grants access only after approval", async () => {
  const { propose, work } = await proposals();
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const proposalId = await propose("share_records", {
    recordId: project.entityId,
    actorId: f.bob,
    level: "edit",
  });
  const grants = () =>
    f.db
      .select({ level: entityGrants.level })
      .from(entityGrants)
      .where(
        and(eq(entityGrants.entityId, project.entityId), eq(entityGrants.actorEntityId, f.bob)),
      );
  expect(await grants()).toEqual([]);
  expect((await work.approveProposal(proposalId)).result.outcome).toMatchObject({
    status: "executed",
    result: { recordId: project.entityId, actorId: f.bob, level: "edit" },
  });
  expect(await grants()).toEqual([{ level: "edit" }]);
});

test("approval binds four tasks in one guarded entity update and deletes all four", async () => {
  const { propose, owner } = await proposals();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const recordIds: string[] = [];
  for (const title of ["A", "B", "C", "D"]) {
    const task = await repos.tasks.create({ projectEntityId: project.entityId, title });
    recordIds.push(task.entityId);
  }
  const id = await propose("delete_records", { recordType: "task", recordIds });
  const { db, queries } = recordQueries();
  const work = await ownerAgentWork(db, owner);
  expect((await work.approveProposal(id)).result.outcome).toMatchObject({
    status: "executed",
    result: { recordIds },
  });
  for (const taskId of recordIds) expect(await deletedAt(taskId)).not.toBeNull();
  const bindings = queries.filter(
    (query) => query.includes('update "entities"') && query.includes("date_trunc"),
  );
  expect(bindings).toHaveLength(1);
});

test("an approval fails when the task changed after it was proposed", async () => {
  const { propose, work } = await proposals();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Plan" });
  const other = await repos.tasks.create({ projectEntityId: project.entityId, title: "Keep too" });
  const proposalId = await propose("delete_records", {
    recordType: "task",
    recordIds: [other.entityId, task.entityId],
  });
  await repos.tasks.update(task.entityId, { title: "Renamed" });
  expect((await work.approveProposal(proposalId)).result.outcome).toEqual({
    status: "failed",
    error: staleProposalError,
  });
  expect(await deletedAt(task.entityId)).toBeNull();
  expect(await deletedAt(other.entityId)).toBeNull();
});

test("a later deletion failure rolls back earlier deletions in the batch", async () => {
  const { propose, work } = await proposals();
  const repos = f.forActor(f.alice);
  const active = await repos.projects.create({ name: "Active" });
  const archived = await repos.projects.create({ name: "Archived" });
  const first = await repos.tasks.create({ projectEntityId: active.entityId, title: "First" });
  const second = await repos.tasks.create({ projectEntityId: archived.entityId, title: "Second" });
  await repos.projects.archive(archived.entityId);
  const proposalId = await propose("delete_records", {
    recordType: "task",
    recordIds: [first.entityId, second.entityId],
  });
  expect((await work.approveProposal(proposalId)).result.outcome.status).toBe("failed");
  expect(await deletedAt(first.entityId)).toBeNull();
  expect(await deletedAt(second.entityId)).toBeNull();
});

test("a batch with one inaccessible target creates no proposal and deletes nothing", async () => {
  const { propose } = await proposals();
  const repos = f.forActor(f.alice);
  const own = await repos.projects.create({ name: "Mine" });
  const task = await repos.tasks.create({ projectEntityId: own.entityId, title: "Keep" });
  const bob = f.forActor(f.bob);
  const secret = await bob.projects.create({ name: "Private" });
  const other = await bob.tasks.create({ projectEntityId: secret.entityId, title: "Secret" });
  expect(
    await rejection(
      propose("delete_records", {
        recordType: "task",
        recordIds: [task.entityId, other.entityId],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  expect(await deletedAt(task.entityId)).toBeNull();
  expect(await deletedAt(other.entityId)).toBeNull();
});
