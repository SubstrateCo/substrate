import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { AccessDeniedError, ValidationError } from "../../../errors";
import {
  agentRequests,
  agentWorkItems,
  entities,
  member,
  entityActivity,
  idempotentRequests,
} from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";

const f = setupDatabase();

test("MCP project label operations and task selections return resolved labels and replay IDs", async () => {
  const { call } = await tools();
  const input = {
    requestId: crypto.randomUUID(),
    records: [{ name: "Labels", taskLabels: [{ name: "Bug", color: "#ef4444" }] }],
  };
  const created = await call("create_projects", input);
  expect(await call("create_projects", input)).toEqual(created);
  const project = created.records[0]!.detail;
  expect(created.records[0]!.recordId).toBe(project.id);
  const bug = project.taskLabels[0]!;
  const task = (
    await call("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId: project.id, title: "Fix it", labelIds: [bug.id] }],
    })
  ).records[0]!.detail;
  expect(task.labels).toEqual([bug]);
  const updated = (
    await call("update_projects", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: project.id,
          changes: {
            taskLabelChanges: {
              update: [{ id: bug.id, name: "Defect" }],
              add: [{ name: "Frontend", color: "#000000" }],
            },
          },
        },
      ],
    })
  ).records[0]!.detail;
  expect(updated.taskLabels).toHaveLength(2);
  expect(updated.taskLabels[0]).toEqual({ ...bug, name: "Defect" });
  expect((await call("list_tasks", { projectId: project.id })).items[0]!.labels).toEqual([
    { ...bug, name: "Defect" },
  ]);
  const frontend = updated.taskLabels[1]!;
  expect(
    (
      await call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: task.id, changes: { labelIds: [frontend.id] } }],
      })
    ).records[0]!.detail.labels,
  ).toEqual([frontend]);
  expect(
    (
      await call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: task.id, changes: { description: "Keep labels" } }],
      })
    ).records[0]!.detail.labels,
  ).toEqual([frontend]);
  await call("update_projects", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: project.id,
        changes: { taskLabelChanges: { remove: [frontend.id] } },
      },
    ],
  });
  expect(detail("task", await call("get_record", { recordId: task.id })).labels).toEqual([]);
});

test("MCP move accepts destination labels and rolls back a move with invalid labels", async () => {
  const { call } = await tools();
  const r = f.forActor(f.alice);
  const from = await r.projects.create({
    name: "From",
    taskLabels: [{ name: "Bug", color: "#ef4444" }],
  });
  const to = await r.projects.create({
    name: "To",
    taskLabels: [{ name: "Review", color: "#000000" }],
  });
  const root = await r.tasks.create({
    projectEntityId: from.entityId,
    title: "Root",
    labelIds: [from.taskLabels[0]!.id],
  });
  const child = await r.tasks.create({
    projectEntityId: from.entityId,
    title: "Child",
    parentTaskEntityId: root.entityId,
    labelIds: root.labelIds,
  });
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: root.entityId,
            changes: { projectId: to.entityId, title: "Must roll back", labelIds: root.labelIds },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await r.tasks.get(root.entityId)).toMatchObject({
    title: "Root",
    projectEntityId: from.entityId,
    labelIds: root.labelIds,
  });
  expect((await r.tasks.get(child.entityId)).projectEntityId).toBe(from.entityId);
  const moved = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: root.entityId,
          changes: { projectId: to.entityId, labelIds: [to.taskLabels[0]!.id] },
        },
      ],
    })
  ).records[0]!.detail;
  expect(moved.labels).toEqual(to.taskLabels);
  expect((await r.tasks.get(child.entityId)).labelIds).toEqual([]);
});

async function tools() {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const call = <K extends Parameters<typeof fixture.call>[0]>(
    tool: K,
    input: Parameters<typeof fixture.call>[1],
  ) => fixture.call(tool, input, turn);
  const pending = (tool: ServerToolName, input: Parameters<typeof fixture.call>[1]) =>
    fixture.pending(tool, input, turn);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const approve = async (requestId: string) =>
    (await work.approveProposal(requestId)).result.outcome;
  return { ...fixture, call, pending, approve, work };
}

test("create_projects and update_projects write as the agent and replay their result", async () => {
  const { call } = await tools();
  const input = {
    requestId: crypto.randomUUID(),
    records: [{ name: "Launch", description: "Q3" }],
  };
  const result = await call("create_projects", input);
  const created = result.records[0]!.detail;
  expect(created).toMatchObject({
    name: "Launch",
    description: "Q3",
    archived: false,
    yourLevel: "owner",
    members: [{ actor: { id: f.alice, type: "human" }, level: "owner" }],
  });
  expect(await call("create_projects", input)).toEqual(result);

  const renamed = (
    await call("update_projects", {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: created.id, changes: { name: "Launch v2" } }],
    })
  ).records[0]!.detail;
  expect(renamed).toMatchObject({ name: "Launch v2", description: "Q3" });
  expect(
    await rejection(
      call("update_projects", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: created.id, changes: {} }],
      }),
    ),
  ).toBeInstanceOf(ZodError);
});

test("project batches return ordered details, replay updates, and roll back later failures", async () => {
  const { call } = await tools();
  const created = await call("create_projects", {
    requestId: crypto.randomUUID(),
    records: [
      { name: "First", taskLabels: [{ name: "Bug", color: "#ef4444" }] },
      { name: "Second", description: "Keep me" },
    ],
  });
  expect(
    created.records.map(({ recordId, detail }) => [recordId === detail.id, detail.name]),
  ).toEqual([
    [true, "First"],
    [true, "Second"],
  ]);
  const [first, second] = created.records;
  const input: Parameters<typeof call>[1] = {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: second!.recordId, changes: { name: "Second updated" } },
      { recordId: first!.recordId, changes: { description: "First updated" } },
    ],
  };
  const updated = await call("update_projects", input);
  expect(updated.records.map(({ recordId }) => recordId)).toEqual([
    second!.recordId,
    first!.recordId,
  ]);
  expect(updated.records[0]!.detail).toMatchObject({
    name: "Second updated",
    description: "Keep me",
  });
  expect(await call("update_projects", input)).toEqual(updated);
  expect(
    await rejection(
      call("update_projects", {
        requestId: crypto.randomUUID(),
        updates: [
          { recordId: second!.recordId, changes: { name: "Must roll back" } },
          {
            recordId: first!.recordId,
            changes: { taskLabelChanges: { add: [{ name: "Bug", color: "#000000" }] } },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(detail("project", await call("get_record", { recordId: second!.recordId })).name).toBe(
    "Second updated",
  );
  const before = (await call("list_projects", {})).items;
  expect(
    await rejection(
      call("create_projects", {
        requestId: crypto.randomUUID(),
        records: [
          { name: "Must roll back" },
          {
            name: "Invalid",
            taskLabels: [
              { name: "Duplicate", color: "#000000" },
              { name: "Duplicate", color: "#ffffff" },
            ],
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await call("list_projects", {})).items).toEqual(before);
});

test("task batches roll back earlier writes when a later task has invalid project labels", async () => {
  const { call } = await tools();
  const project = await f.forActor(f.alice).projects.create({ name: "Batch" });
  expect(
    await rejection(
      call("create_tasks", {
        requestId: crypto.randomUUID(),
        records: [
          { projectId: project.entityId, title: "Must roll back" },
          { projectId: project.entityId, title: "Invalid", labelIds: [crypto.randomUUID()] },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await call("list_tasks", { projectId: project.entityId })).items).toEqual([]);
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      { projectId: project.entityId, title: "First" },
      { projectId: project.entityId, title: "Second" },
    ],
  };
  const created = await call("create_tasks", input);
  expect(
    created.records.map(({ recordId, detail }) => [recordId === detail.id, detail.title]),
  ).toEqual([
    [true, "First"],
    [true, "Second"],
  ]);
  expect(await call("create_tasks", input)).toEqual(created);
  const [first, second] = created.records;
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          { recordId: first!.recordId, changes: { title: "Must roll back" } },
          { recordId: second!.recordId, changes: { labelIds: [crypto.randomUUID()] } },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(detail("task", await call("get_record", { recordId: first!.recordId })).title).toBe(
    "First",
  );
});

test("task batch moves run in input order and return final overlapping subtree details", async () => {
  const { call } = await tools();
  const repos = f.forActor(f.alice);
  const from = await repos.projects.create({ name: "From" });
  const to = await repos.projects.create({ name: "To" });
  const parent = await repos.tasks.create({ projectEntityId: from.entityId, title: "Parent" });
  const child = await repos.tasks.create({
    projectEntityId: from.entityId,
    parentTaskEntityId: parent.entityId,
    title: "Child",
  });
  const input: Parameters<typeof call>[1] = {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: parent.entityId, changes: { projectId: to.entityId } },
      { recordId: child.entityId, changes: { parentTaskId: null } },
    ],
  };
  const result = await call("update_tasks", input);
  expect(result.records.map(({ recordId }) => recordId)).toEqual([parent.entityId, child.entityId]);
  expect(result.records[0]!.detail).toMatchObject({
    project: { id: to.entityId },
    subtaskCount: 0,
  });
  expect(result.records[1]!.detail).toMatchObject({
    project: { id: to.entityId },
    parent: null,
  });
  expect(await call("update_tasks", input)).toEqual(result);
});

test("follow-up task batches share the envelope receipt and preserve each source record", async () => {
  const { call } = await tools();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Sales" });
  const contact = await repos.contacts.create({ displayName: "Buyer" });
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      { projectId: project.entityId, sourceRecordId: contact.entityId, title: "Call buyer" },
      { projectId: project.entityId, sourceRecordId: contact.entityId, title: "Send proposal" },
    ],
  };
  const result = await call("create_tasks", input);
  expect(await call("create_tasks", input)).toEqual(result);
  expect(
    new Set(
      (await repos.contactRecords.followUps(contact.entityId)).tasks.map((task) => task.entityId),
    ),
  ).toEqual(new Set(result.records.map(({ recordId }) => recordId)));
  expect(
    await f.db
      .select({
        operation: idempotentRequests.operation,
        requestId: idempotentRequests.requestId,
      })
      .from(idempotentRequests),
  ).toEqual([{ operation: "create_tasks", requestId: input.requestId }]);
});

test("batch write replays require current access to every returned record", async () => {
  const { call } = await tools();
  const createProjects = {
    requestId: crypto.randomUUID(),
    records: [{ name: "Keep access" }, { name: "Lose access" }],
  };
  const projects = await call("create_projects", createProjects);
  const updateProjects = {
    requestId: crypto.randomUUID(),
    updates: projects.records.map(({ recordId }) => ({
      recordId,
      changes: { description: "Updated" },
    })),
  };
  await call("update_projects", updateProjects);
  const createTasks = {
    requestId: crypto.randomUUID(),
    records: projects.records.map(({ recordId }, index) => ({
      projectId: recordId,
      title: `Task ${index}`,
    })),
  };
  const tasks = await call("create_tasks", createTasks);
  const updateTasks = {
    requestId: crypto.randomUUID(),
    updates: tasks.records.map(({ recordId }) => ({
      recordId,
      changes: { priority: "high" },
    })),
  };
  await call("update_tasks", updateTasks);
  const lostProject = projects.records[1]!.recordId;
  await f.forActor(f.alice).permissions.grant({
    entityId: lostProject,
    actorEntityId: f.bob,
    level: "owner",
  });
  await f.forActor(f.bob).permissions.revoke({
    entityId: lostProject,
    actorEntityId: f.alice,
  });
  for (const [tool, input] of [
    ["create_projects", createProjects],
    ["update_projects", updateProjects],
    ["create_tasks", createTasks],
    ["update_tasks", updateTasks],
  ] as const)
    expect(await rejection(call(tool, input))).toBeInstanceOf(AccessDeniedError);
});

test("project reads show the archived state, the caller's level and direct members", async () => {
  const { call } = await tools();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const bob = f.forActor(f.bob);
  const shared = await bob.projects.create({ name: "Bob's" });
  await bob.permissions.grant({ entityId: shared.entityId, actorEntityId: f.alice, level: "view" });
  const archived = await f.forActor(f.alice).projects.create({ name: "Old" });
  await f.forActor(f.alice).projects.archive(archived.entityId);

  expect(detail("project", await call("get_record", { recordId: shared.entityId }))).toMatchObject({
    archived: false,
    yourLevel: "view",
    members: expect.arrayContaining([
      { actor: { id: f.alice, name: expect.any(String), type: "human" }, level: "view" },
      { actor: { id: f.bob, name: expect.any(String), type: "human" }, level: "owner" },
    ]),
  });
  const names = async (filter?: string) =>
    (await call("list_projects", filter ? { archived: filter } : {})).items.map((item) => [
      item.name,
      item.archived,
    ]);
  expect(await names()).toEqual([["Bob's", false]]);
  expect(await names("archived")).toEqual([["Old", true]]);
  expect(await names("all")).toEqual([
    ["Bob's", false],
    ["Old", true],
  ]);
  expect(
    detail("project", await call("get_record", { recordId: archived.entityId })),
  ).toMatchObject({
    archived: true,
  });
  for (const projectId of [archived.entityId, shared.entityId])
    expect(
      await rejection(
        call("update_projects", {
          requestId: crypto.randomUUID(),
          updates: [{ recordId: projectId, changes: { name: "X" } }],
        }),
      ),
    ).toBeInstanceOf(projectId === archived.entityId ? ValidationError : AccessDeniedError);
});

test("update_tasks moves a task with its subtasks to another project and under a new parent", async () => {
  const { agent, call } = await tools();
  const repos = f.forActor(f.alice);
  const from = await repos.projects.create({ name: "From" });
  const to = await repos.projects.create({ name: "To" });
  const task = await repos.tasks.create({ projectEntityId: from.entityId, title: "Move me" });
  const subtask = await repos.tasks.create({
    projectEntityId: from.entityId,
    parentTaskEntityId: task.entityId,
    title: "Comes along",
  });
  const parent = await repos.tasks.create({ projectEntityId: to.entityId, title: "New parent" });

  const moved = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: task.entityId,
          changes: { projectId: to.entityId, parentTaskId: parent.entityId },
        },
      ],
    })
  ).records[0]!.detail;
  expect(moved).toMatchObject({
    project: { id: to.entityId, name: "To" },
    parent: { id: parent.entityId },
    subtaskCount: 1,
  });
  expect(detail("task", await call("get_record", { recordId: subtask.entityId })).project.id).toBe(
    to.entityId,
  );
  const moves = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, task.entityId));
  expect(moves.find((row) => row.action === "project_changed")?.actorEntityId).toBe(agent.actorId);

  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: task.entityId,
            changes: { projectId: to.entityId, parentTaskId: subtask.entityId },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const top = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: task.entityId,
          changes: { projectId: to.entityId, parentTaskId: null },
        },
      ],
    })
  ).records[0]!.detail;
  expect(top).toMatchObject({ project: { id: to.entityId }, parent: null });
});

test("moving a task needs edit access on the destination and an active destination", async () => {
  const { call } = await tools();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const repos = f.forActor(f.alice);
  const own = await repos.projects.create({ name: "Mine" });
  const task = await repos.tasks.create({ projectEntityId: own.entityId, title: "Task" });
  const bob = f.forActor(f.bob);
  const readOnly = await bob.projects.create({ name: "Bob's" });
  await bob.permissions.grant({
    entityId: readOnly.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const archived = await repos.projects.create({ name: "Old" });
  await repos.projects.archive(archived.entityId);

  const move = (projectId: string) =>
    rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: task.entityId, changes: { projectId, parentTaskId: null } }],
      }),
    );
  expect(await move(readOnly.entityId)).toBeInstanceOf(AccessDeniedError);
  expect(await move(archived.entityId)).toBeInstanceOf(ValidationError);
  expect(detail("task", await call("get_record", { recordId: task.entityId })).project.id).toBe(
    own.entityId,
  );
});

const requestId = () => crypto.randomUUID();

test("delete_records rejects empty, duplicate, oversized, and untyped batches", async () => {
  const { pending } = await tools();
  const id = crypto.randomUUID();
  const inputs: Parameters<typeof pending>[1][] = [
    { recordType: "task", recordIds: [] },
    { recordType: "task", recordIds: [id, id] },
    { recordType: "task", recordIds: Array.from({ length: 101 }, () => crypto.randomUUID()) },
    { recordIds: [id] },
    { recordType: "contact", recordIds: [id] },
  ];
  for (const input of inputs) {
    expect(
      await rejection(pending("delete_records", { requestId: requestId(), ...input })),
    ).toBeInstanceOf(ZodError);
  }
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("a task batch waits for one approval, handles overlapping subtasks, and runs once", async () => {
  const { pending, approve, call } = await tools();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Parent" });
  const subtask = await repos.tasks.create({
    projectEntityId: project.entityId,
    parentTaskEntityId: task.entityId,
    title: "Child",
  });
  const other = await repos.tasks.create({ projectEntityId: project.entityId, title: "Other" });
  const input = {
    requestId: requestId(),
    recordType: "task",
    recordIds: [task.entityId, subtask.entityId, other.entityId],
  };
  const proposalId = await pending("delete_records", input);
  expect(await pending("delete_records", input)).toBe(proposalId);
  expect(await f.db.select().from(agentRequests)).toHaveLength(1);
  expect(detail("task", await call("get_record", { recordId: task.entityId })).id).toBe(
    task.entityId,
  );
  expect(await approve(proposalId)).toEqual({
    status: "executed",
    receipt: { kind: "done", tool: "delete_records" },
    result: { deleted: true, recordType: "task", recordIds: input.recordIds },
  });
  for (const id of input.recordIds)
    expect(await rejection(call("get_record", { recordId: id }))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(approve(proposalId))).toBeInstanceOf(Error);
  const wakes = await f.db
    .select()
    .from(agentWorkItems)
    .where(eq(agentWorkItems.source, "approval_result"));
  expect(wakes).toHaveLength(1);
});

test("a declined deletion runs nothing", async () => {
  const { pending, work, call } = await tools();
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Keep",
  });
  const proposalId = await pending("delete_records", {
    requestId: requestId(),
    recordType: "task",
    recordIds: [task.entityId],
  });
  expect((await work.declineProposal(proposalId)).result.outcome).toEqual({ status: "declined" });
  expect(detail("task", await call("get_record", { recordId: task.entityId })).id).toBe(
    task.entityId,
  );
});

test("a deletion whose task was deleted before the decision is dismissed with that reason", async () => {
  const { pending, work } = await tools();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Work" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Gone" });
  const proposalId = await pending("delete_records", {
    requestId: requestId(),
    recordType: "task",
    recordIds: [task.entityId],
  });
  await alice.tasks.delete(task.entityId, project.entityId);
  // The agent learns why from the outcome, in the same decision.
  expect((await work.declineProposal(proposalId)).result.outcome).toEqual({
    status: "declined",
    reason: "target_deleted",
  });
});
test("a project is archived, restored, archived again and deleted on approval", async () => {
  const { call, pending, approve } = await tools();
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const input = () => ({ requestId: requestId(), recordIds: [project.entityId] });
  const deletion = () => ({
    requestId: requestId(),
    recordType: "project",
    recordIds: [project.entityId],
  });
  const deleting = await rejection(pending("delete_records", deletion()));
  expect(deleting).toBeInstanceOf(ValidationError);
  expect(deleting.message).toBe("Archive the project first.");
  expect(await call("archive_records", { ...input(), archived: true })).toEqual({
    recordIds: [project.entityId],
    archived: true,
  });
  expect(await call("archive_records", { ...input(), archived: false })).toMatchObject({
    archived: false,
  });
  expect((await call("get_record", { recordId: project.entityId })).archived).toBe(false);
  await call("archive_records", { ...input(), archived: true });
  const proposalId = await pending("delete_records", deletion());
  expect((await call("get_record", { recordId: project.entityId })).archived).toBe(true);
  expect(await approve(proposalId)).toMatchObject({
    status: "executed",
    receipt: { kind: "done", tool: "delete_records" },
  });
  expect(await rejection(call("get_record", { recordId: project.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
});
test("share_record cannot silently unassign tasks when revoking project access", async () => {
  const { call } = await tools();
  const owner = f.forActor(f.alice);
  const { entityId: recordId } = await owner.projects.create({ name: "Private" });
  await owner.projects.share(recordId, f.bob, "view");
  const task = await owner.tasks.create({
    projectEntityId: recordId,
    title: "Keep",
    assigneeActorEntityId: f.bob,
  });
  expect(
    await rejection(
      call("share_record", {
        requestId: requestId(),
        recordId,
        actorId: f.bob,
        level: null,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await f.forActor(f.bob).tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.bob);
});

test("sharing grants and revokes a person's access, never an agent's", async () => {
  const { agent, call } = await tools();
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const members = async () =>
    detail("project", await call("get_record", { recordId: project.entityId })).members;
  const shared = await call("share_record", {
    requestId: requestId(),
    recordId: project.entityId,
    actorId: f.bob,
    level: "edit",
  });
  expect(shared).toEqual({ recordId: project.entityId, actorId: f.bob, level: "edit" });
  expect(await members()).toContainEqual(
    expect.objectContaining({ actor: expect.objectContaining({ id: f.bob }), level: "edit" }),
  );
  const revoked = await call("share_record", {
    requestId: requestId(),
    recordId: project.entityId,
    actorId: f.bob,
    level: null,
  });
  expect(revoked).toEqual({ recordId: project.entityId, actorId: f.bob, level: null });
  expect((await members()).map((row) => row.actor.id)).not.toContain(f.bob);
  expect(
    await rejection(
      call("share_record", {
        requestId: requestId(),
        recordId: project.entityId,
        actorId: agent.actorId,
        level: "view",
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("owner actions need owner access, not edit access", async () => {
  const { call } = await tools();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Bob's" });
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const recordId = project.entityId;
  expect(
    await rejection(
      call("archive_records", {
        requestId: requestId(),
        recordIds: [recordId],
        archived: true,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  for (const [tool, extra] of [
    ["share_record", { actorId: f.bob, level: "view" }],
    ["share_record", { actorId: f.bob, level: null }],
  ] as const)
    expect(
      await rejection(call(tool, { requestId: requestId(), recordId, ...extra })),
    ).toBeInstanceOf(AccessDeniedError);
});

test("list_tasks combines project, status and assignee filters before paging", async () => {
  const { call } = await tools();
  const projects = await call("create_projects", {
    requestId: requestId(),
    records: [{ name: "Selected" }, { name: "Other" }],
  });
  const project = projects.records[0]!.detail;
  const other = projects.records[1]!.detail;
  const task = (projectId: string, title: string, status: string, assigned = true) =>
    call("create_tasks", {
      requestId: requestId(),
      records: [{ projectId, title, status, assigneeActorId: assigned ? "owner" : null }],
    }).then((result) => result.records[0]!.detail);
  const selected = await task(project.id, "Selected task", "in_progress");
  await task(project.id, "Wrong status", "completed");
  await task(project.id, "Unassigned", "in_progress", false);
  await task(other.id, "Other project", "in_progress");
  const input = {
    projectId: project.id,
    statuses: ["in_progress"],
    assigneeActorId: "owner",
    limit: 1,
  };
  const page = await call("list_tasks", input);
  expect(page.items.map((item) => item.id)).toEqual([selected.id]);
  expect(page.nextCursor).toBeNull();
  expect((await call("list_tasks", { ...input, assigneeActorId: f.alice })).items).toMatchObject([
    { id: selected.id, assignee: { id: f.alice } },
  ]);
  expect((await call("list_tasks", { ...input, assigneeActorId: "me" })).items).toEqual([]);
});

test("list_tasks filters by priority, a due-date range and the last change", async () => {
  const { call } = await tools();
  const project = (
    await call("create_projects", {
      requestId: requestId(),
      records: [{ name: "Launch" }],
    })
  ).records[0]!.detail;
  const task = (title: string, fields: Record<string, string> = {}) =>
    call("create_tasks", {
      requestId: requestId(),
      records: [{ projectId: project.id, title, ...fields }],
    }).then((result) => result.records[0]!.detail);
  await task("Fix outage", { priority: "urgent", dueDate: "2026-12-08" });
  const docs = await task("Tidy docs", { priority: "low", dueDate: "2026-12-10" });
  await task("Plan Q1", { priority: "high", dueDate: "2026-12-20" });
  await task("Someday");
  const titles = async (input: Parameters<typeof call>[1]) =>
    (await call("list_tasks", input)).items.map((item) => item.title).sort();
  expect(await titles({ priorities: ["urgent", "high"] })).toEqual(["Fix outage", "Plan Q1"]);
  // dueFrom is inclusive, dueBefore is exclusive, and a task without a due date matches neither.
  expect(await titles({ dueFrom: "2026-12-08", dueBefore: "2026-12-10" })).toEqual(["Fix outage"]);
  expect(await titles({ dueFrom: "2026-12-10" })).toEqual(["Plan Q1", "Tidy docs"]);
  // Filters combine with AND.
  expect(await titles({ dueFrom: "2026-12-10", priorities: ["high"] })).toEqual(["Plan Q1"]);

  // Every task last changed long ago; then one is completed now.
  await f.db
    .update(entities)
    .set({ updatedAt: new Date("2026-01-01T00:00:00Z") })
    .where(eq(entities.entityType, "task"));
  await call("update_tasks", {
    requestId: requestId(),
    updates: [{ recordId: docs.id, changes: { status: "completed" } }],
  });
  const since = "2026-06-01T00:00:00Z";
  expect(await titles({ updatedSince: since })).toEqual(["Tidy docs"]);
  expect(await titles({ updatedSince: since, statuses: ["completed"] })).toEqual(["Tidy docs"]);
  expect(await titles({ updatedSince: since, statuses: ["not_started"] })).toEqual([]);
});
