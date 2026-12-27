import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail, dmToolsFixture } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { readObjectExtensions } from "../../objects/extensions/repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

for (const owner of ["workspace", "project"] as const) {
  test(`compact task extension replay follows the current record's ${owner} field scope`, async () => {
    const { call } = await dmToolsFixture(f);
    const repos = f.forActor(f.alice);
    const project = await repos.projects.create({ name: "Source" });
    const destination = await repos.projects.create({ name: "Destination" });
    const ctx = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const field = columnDefinition.parse({ id: crypto.randomUUID(), name: "Region", type: "text" });
    await provisionExtensionFields(ctx, {
      objectKey: "task",
      owner: owner === "workspace" ? "workspace" : `project-task:${project.entityId}`,
      expectedSchemaVersion: 0,
      fields: [field],
    });
    const create = {
      requestId: crypto.randomUUID(),
      returning: "ids",
      records: [
        {
          projectId: project.entityId,
          title: "Extended",
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: 0,
            set: { [field.id]: "North" },
          },
        },
      ],
    };
    const created = await call("create_tasks", create);
    const taskId = created.recordIds![0]!;
    expect(await call("create_tasks", create)).toEqual(created);
    const update = {
      requestId: crypto.randomUUID(),
      returning: "ids",
      recordIds: [taskId],
      changes: {
        projectId: project.entityId,
        extensions: { expectedSchemaVersion: 1, expectedVersion: 1, set: { [field.id]: "South" } },
      },
    };
    const updated = await call("update_tasks", update);
    expect(updated).toEqual({ records: [], recordIds: [taskId] });
    expect(await call("update_tasks", update)).toEqual(updated);
    expect(await readObjectExtensions(ctx, { objectKey: "task", entityId: taskId })).toMatchObject({
      version: 2,
      values: { [field.id]: "South" },
    });
    await repos.tasks.move(taskId, project.entityId, destination.entityId, null);
    if (owner === "workspace") {
      await repos.projects.share(project.entityId, f.bob, "owner");
      await f.forActor(f.bob).permissions.revoke({
        entityId: project.entityId,
        actorEntityId: f.alice,
      });
      expect(await call("create_tasks", create)).toEqual(created);
      expect(await call("update_tasks", update)).toEqual(updated);
      await repos.projects.share(destination.entityId, f.bob, "owner");
      await f.forActor(f.bob).permissions.revoke({
        entityId: destination.entityId,
        actorEntityId: f.alice,
      });
    }
    expect(await rejection(call("create_tasks", create))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(call("update_tasks", update))).toBeInstanceOf(AccessDeniedError);
  });
}

test("compact project/task receipts preserve input order, final moves, and replay access", async () => {
  const { call } = await dmToolsFixture(f);
  const projectInput = {
    requestId: crypto.randomUUID(),
    returning: "ids",
    records: [{ name: "From" }, { name: "To" }],
  };
  const projects = await call("create_projects", projectInput);
  const from = projects.recordIds![0]!;
  const to = projects.recordIds![1]!;
  expect(projects).toEqual({ records: [], recordIds: [from, to] });
  expect(from).not.toBe(to);
  expect(detail("project", await call("get_records", { recordId: from! })).name).toBe("From");
  expect(detail("project", await call("get_records", { recordId: to! })).name).toBe("To");
  expect(await call("create_projects", projectInput)).toEqual(projects);
  const projectUpdate: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    returning: "ids",
    updates: [
      { recordId: to!, changes: { name: "Destination" } },
      { recordId: from!, changes: { description: "Keep" } },
    ],
  };
  const updatedProjects = await call("update_projects", projectUpdate);
  expect(updatedProjects).toEqual({ records: [], recordIds: [to, from] });
  expect(await call("update_projects", projectUpdate)).toEqual(updatedProjects);
  const taskInput = {
    requestId: crypto.randomUUID(),
    returning: "ids",
    records: [
      { projectId: from!, title: "Parent" },
      { projectId: from!, title: "Child" },
    ],
  };
  const tasks = await call("create_tasks", taskInput);
  const parent = tasks.recordIds![0]!;
  const child = tasks.recordIds![1]!;
  expect(tasks).toEqual({ records: [], recordIds: [parent, child] });
  expect(detail("task", await call("get_records", { recordId: parent! })).title).toBe("Parent");
  expect(detail("task", await call("get_records", { recordId: child! })).title).toBe("Child");
  expect(await call("create_tasks", taskInput)).toEqual(tasks);
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    returning: "ids",
    updates: [{ recordId: child!, changes: { parentTaskId: parent! } }],
  });
  const move: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    returning: "ids",
    updates: [
      { recordId: parent!, changes: { projectId: to! } },
      { recordId: child!, changes: { parentTaskId: null } },
    ],
  };
  const moved = await call("update_tasks", move);
  expect(moved).toEqual({ records: [], recordIds: [parent, child] });
  expect(await call("update_tasks", move)).toEqual(moved);
  expect(detail("task", await call("get_records", { recordId: parent! }))).toMatchObject({
    project: { id: to },
    subtaskCount: 0,
  });
  expect(detail("task", await call("get_records", { recordId: child! }))).toMatchObject({
    project: { id: to },
    parent: null,
  });
  await f.forActor(f.alice).projects.share(to!, f.bob, "owner");
  await f.forActor(f.bob).permissions.revoke({ entityId: to!, actorEntityId: f.alice });
  for (const [tool, input] of [
    ["create_projects", projectInput],
    ["update_projects", projectUpdate],
    ["create_tasks", taskInput],
    ["update_tasks", move],
  ] as const)
    expect(await rejection(call(tool, input))).toBeInstanceOf(AccessDeniedError);
});

test("compact task writes roll back a later failure and proposals retain their compact receipt", async () => {
  const fixture = await dmToolsFixture(f);
  const { call } = fixture;
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const created = await call("create_tasks", {
    requestId: crypto.randomUUID(),
    returning: "ids",
    records: ["First", "Second"].map((title) => ({ projectId: project.entityId, title })),
  });
  const first = created.recordIds![0]!;
  const second = created.recordIds![1]!;
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        returning: "ids",
        updates: [
          { recordId: first!, changes: { title: "Must roll back" } },
          { recordId: second!, changes: { labelIds: [crypto.randomUUID()] } },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(detail("task", await call("get_records", { recordId: first! })).title).toBe("First");
  const input = {
    requestId: crypto.randomUUID(),
    returning: "ids",
    updates: [
      { recordId: second!, changes: { title: "Second approved" } },
      { recordId: first!, changes: { title: "First approved" } },
    ],
  };
  const proposal = await fixture.propose("update_tasks", input, fixture.turn);
  const work = await ownerAgentWork(f.db, fixture.owner);
  expect((await work.approveProposal(proposal)).result.outcome).toMatchObject({
    status: "executed",
    receipt: { kind: "record", entityType: "task", entityId: second },
    result: { records: [], recordIds: [second, first] },
  });
  expect(await rejection(work.approveProposal(proposal))).toBeInstanceOf(Error);
  expect(detail("task", await call("get_records", { recordId: first! })).title).toBe(
    "First approved",
  );
});

test("compact create approvals name the created record, not a task's destination project", async () => {
  const fixture = await dmToolsFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Destination" });
  const work = await ownerAgentWork(f.db, fixture.owner);
  for (const [tool, records, entityType] of [
    ["create_tasks", [{ projectId: project.entityId, title: "Approved task" }], "task"],
    ["create_projects", [{ name: "Approved project" }], "project"],
  ] as const) {
    const proposal = await fixture.propose(
      tool,
      { requestId: crypto.randomUUID(), records: [...records], returning: "ids" },
      fixture.turn,
    );
    const outcome = (await work.approveProposal(proposal)).result.outcome;
    if (outcome.status !== "executed") throw new Error(`Approval ${outcome.status}`);
    const result = mcpTools[tool].output.parse(outcome.result);
    expect(result).toMatchObject({ records: [], recordIds: [expect.any(String)] });
    expect(outcome.receipt).toEqual({
      kind: "record",
      entityType,
      entityId: result.recordIds![0]!,
    });
    expect(result.recordIds![0]).not.toBe(project.entityId);
    expect((await fixture.call("get_records", { recordId: result.recordIds![0]! })).type).toBe(
      entityType,
    );
  }
});
