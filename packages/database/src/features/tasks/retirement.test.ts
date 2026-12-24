import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../core/repository-context";
import { workspaceContext } from "../../core/session/workspace";
import { ConflictError } from "../../errors";
import { ownerAgentWork } from "../../testing/agent-work/agent-work";
import { executionFixture } from "../../testing/agent-work/execution";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { accountAttention } from "../attention/summary";
import { externalAssistant } from "../external-assistants/inbox/test-support";
import { proposeExternalCall } from "../external-assistants/requests/requests";
import { changeObjectFieldAvailability } from "../objects/field-availability";
import { assignedTasks, listDueTasks } from "./queries/attention";
import { queryTasks } from "./queries/queries";
import { requireTaskWrite, updateTaskFields } from "./repository";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = () => new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
function change(
  objectKey: "task" | "project",
  fieldId: string,
  expectedSchemaVersion = 0,
  action: ChangeObjectFieldAvailability["action"] = "retire",
) {
  return changeObjectFieldAvailability(ctx(), {
    objectKey,
    fieldId,
    action,
    expectedSchemaVersion,
  });
}

test("native task and project edits preserve hidden values, completed status and assignment", async () => {
  const { projects, tasks } = f.forActor(f.alice);
  const { entityId: projectEntityId } = await projects.create({
    name: "P",
    description: "private",
  });
  const fields = { description: "hidden", priority: "high", dueDate: "2030-06-01" } as const;
  const defaults = { description: "", priority: "none", dueDate: null } as const;
  const workflow = { status: "completed", assigneeActorEntityId: f.alice } as const;
  const { entityId } = await tasks.create({ projectEntityId, title: "T", ...fields, ...workflow });
  let revision = 0;
  for (const id of Object.keys(fields)) await change("task", id, revision++);
  await change("project", "description");
  expect(await tasks.get(entityId)).toMatchObject({ ...defaults, ...workflow });
  expect(await tasks.update(entityId, { title: "Edited" })).toMatchObject({
    ...defaults,
    ...workflow,
  });
  expect(await tasks.create({ projectEntityId, title: "Allowed" })).toMatchObject(defaults);
  for (const patch of [{ description: "" }, { priority: "none" as const }, { dueDate: null }]) {
    expect(await rejection(tasks.update(entityId, patch))).toBeInstanceOf(ConflictError);
    expect(
      await rejection(tasks.create({ projectEntityId, title: "Blocked", ...patch })),
    ).toBeInstanceOf(ConflictError);
  }
  expect(await rejection(queryTasks(ctx(), { priorities: ["high"] }))).toBeInstanceOf(
    ConflictError,
  );
  expect(await rejection(queryTasks(ctx(), { dueFrom: "2029-01-01" }))).toBeInstanceOf(
    ConflictError,
  );
  expect((await projects.get(projectEntityId)).description).toBe("");
  expect(await rejection(projects.update(projectEntityId, { description: "" }))).toBeInstanceOf(
    ConflictError,
  );
  expect(await rejection(projects.create({ name: "Blocked", description: "" }))).toBeInstanceOf(
    ConflictError,
  );
  await projects.update(projectEntityId, { name: "Edited" });
  const destination = await projects.create({ name: "Allowed" });
  expect(await tasks.move(entityId, projectEntityId, destination.entityId, null)).toMatchObject(
    defaults,
  );
  for (const id of Object.keys(fields)) await change("task", id, revision++, "restore");
  await change("project", "description", 1, "restore");
  expect(await projects.get(projectEntityId)).toMatchObject({
    name: "Edited",
    description: "private",
  });
  expect(await tasks.get(entityId)).toMatchObject({ ...fields, ...workflow, title: "Edited" });
  expect(await tasks.update(entityId, defaults)).toMatchObject(defaults);
});

test("a retired follow-up date stops contributing to next actions, focus and account attention", async () => {
  await f.verifyEmails();
  const { projects, contacts, contactRecords } = f.forActor(f.alice);
  const project = await projects.create({ name: "P" });
  const contact = await contacts.create({ displayName: "Buyer" });
  await contactRecords.createFollowUp({
    entityId: contact.entityId,
    projectEntityId: project.entityId,
    requestId: crypto.randomUUID(),
    title: "Call",
    dueDate: "2020-01-01",
    assigneeActorEntityId: f.alice,
    consentToTaskAudience: true,
  });
  const due = () => listDueTasks(ctx(), sql`current_date`, 10);
  expect(await due()).toHaveLength(1);
  expect((await accountAttention(f.db, "alice")).count).toBe(1);
  await change("task", "dueDate");
  expect(await due()).toEqual([]);
  expect((await accountAttention(f.db, "alice")).count).toBe(0);
  expect((await assignedTasks(ctx())).items[0]!.dueDate).toBeNull();
  expect((await contactRecords.followUps(contact.entityId)).nextAction).toBeNull();
  expect((await projects.getDetail(project.entityId)).tasks[0]!.dueDate).toBeNull();
  await change("task", "dueDate", 1, "restore");
  expect((await contactRecords.followUps(contact.entityId)).nextAction?.dueDate).toBe("2020-01-01");
});

test("retired dates cannot select the first 100 assigned tasks or follow-ups", async () => {
  const { projects, tasks, contacts, contactRecords } = f.forActor(f.alice);
  const project = await projects.create({ name: "P" });
  const contact = await contacts.create({ displayName: "Buyer" });
  const ids: string[] = [];
  for (let i = 0; i < 101; i++) {
    const task = await contactRecords.createFollowUp({
      entityId: contact.entityId,
      projectEntityId: project.entityId,
      requestId: crypto.randomUUID(),
      title: `Call ${i}`,
      assigneeActorEntityId: f.alice,
      consentToTaskAudience: true,
    });
    ids.push(task.entityId);
  }
  ids.sort();
  const last = ids[100]!;
  await tasks.update(last, { dueDate: "2020-01-01" });
  expect((await tasks.assigned()).items[0]!.entityId).toBe(last);
  expect((await contactRecords.followUps(contact.entityId)).nextAction?.entityId).toBe(last);
  await change("task", "dueDate");
  const assigned = await tasks.assigned();
  expect(assigned.hasMore).toBe(true);
  expect(assigned.items.map((item) => item.entityId)).toEqual(ids.slice(0, 100));
  const followUps = await contactRecords.followUps(contact.entityId);
  expect(followUps.tasks.map((item) => item.entityId)).toEqual(ids.slice(0, 100));
  expect(followUps.nextAction).toBeNull();
  expect(
    await rejection(
      queryTasks(ctx(), {
        dueBefore: "2030-01-01",
        ascending: true,
        afterEntityId: last,
        limit: 1,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await tasks.update(last, { status: "completed" })).status).toBe("completed");
  expect((await tasks.assigned()).hasMore).toBe(false);
  await change("task", "dueDate", 1, "restore");
  expect(await tasks.get(last)).toMatchObject({ status: "completed", dueDate: "2020-01-01" });
});

test("a stale write probe cannot change a retired field through the common writer", async () => {
  const { projects, tasks } = f.forActor(f.alice);
  const project = await projects.create({ name: "P" });
  const task = await tasks.create({
    projectEntityId: project.entityId,
    title: "T",
    priority: "high",
  });
  await ctx().transaction(async (tx) => {
    const probe = await requireTaskWrite(tx, task.entityId);
    await change("task", "priority");
    expect(
      await rejection(updateTaskFields(tx, probe, { priority: "low", title: "Blocked" })),
    ).toBeInstanceOf(ConflictError);
  });
  await change("task", "priority", 1, "restore");
  expect(await tasks.get(task.entityId)).toMatchObject({ title: "T", priority: "high" });
});

test("task and project description search and task exports respect retirement", async () => {
  await f.verifyEmails();
  const { projects, tasks } = f.forActor(f.alice);
  const { entityId: projectEntityId } = await projects.create({
    name: "P",
    description: "zirconproof",
  });
  await tasks.create({ title: "T", projectEntityId, description: "zirconproof" });
  for (const kind of ["task", "project"] as const) {
    const search = () => f.context().search({ query: "zirconproof", kind });
    expect(await search()).toHaveLength(1);
    await change(kind, "description");
    expect(await search()).toEqual([]);
  }
  expect((await tasks.exportPage(projectEntityId))[0]!.task.description).toBe("");
});

test("MCP rejects stale task receipts, filters and writes but accepts omitted fields", async () => {
  const { call } = await executionFixture(f).fixture();
  const project = { requestId: crypto.randomUUID(), records: [{ name: "P", description: "old" }] };
  const projectId = (await call("create_projects", project)).records[0]!.recordId;
  const create = {
    requestId: crypto.randomUUID(),
    records: [{ projectId, title: "T", priority: "high" as const }],
  };
  const { recordId } = (await call("create_tasks", create)).records[0]!;
  await change("task", "priority");
  await change("project", "description");
  expect(await rejection(call("create_projects", project))).toBeInstanceOf(ConflictError);
  expect(await rejection(call("create_tasks", create))).toBeInstanceOf(ConflictError);
  expect(await rejection(call("list_tasks", { priorities: ["high"] }))).toBeInstanceOf(
    ConflictError,
  );
  expect((await call("list_tasks", {})).items[0]!.priority).toBe("none");
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId, changes: { priority: "none" } }],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  await call("create_tasks", {
    requestId: crypto.randomUUID(),
    records: [{ projectId, title: "Allowed" }],
  });
});

test("approval rechecks task availability after proposal", async () => {
  const { identity } = await externalAssistant(f);
  const { projects, tasks } = f.forActor(f.alice);
  const project = await projects.create({ name: "P" });
  const task = await tasks.create({
    projectEntityId: project.entityId,
    title: "T",
    dueDate: "2030-01-01",
  });
  const { context } = await workspaceContext(f.db, identity);
  const propose = () =>
    context.transaction((tx) =>
      proposeExternalCall(
        tx,
        identity,
        identity,
        {
          tool: "update_tasks",
          input: { updates: [{ recordId: task.entityId, changes: { dueDate: null } }] },
        },
        undefined,
      ),
    );
  const requestId = await propose();
  const projectRequest = await context.transaction((tx) =>
    proposeExternalCall(
      tx,
      identity,
      identity,
      {
        tool: "update_projects",
        input: { updates: [{ recordId: project.entityId, changes: { description: "Blocked" } }] },
      },
      undefined,
    ),
  );
  await change("task", "dueDate");
  await change("project", "description");
  const work = await ownerAgentWork(f.db, { userId: "alice", organizationId: f.orgA });
  expect((await work.approveProposal(requestId)).result.status).toBe("failed");
  expect((await work.approveProposal(projectRequest)).result.status).toBe("failed");
  await change("project", "description", 1, "restore");
  expect((await projects.get(project.entityId)).description).toBe("");
  await change("task", "dueDate", 1, "restore");
  expect((await tasks.get(task.entityId)).dueDate).toBe("2030-01-01");
  expect((await work.approveProposal(await propose())).result.status).toBe("executed");
  expect((await tasks.get(task.entityId)).dueDate).toBeNull();
});
