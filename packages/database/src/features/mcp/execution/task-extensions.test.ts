import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { readObjectExtensions } from "../../objects/extensions/repository";
import { agentWrites } from "../projects/writes";
import { expect, test } from "bun:test";

const f = setupDatabase();
const { fixture } = executionFixture(f);
const context = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

async function extensionsFixture() {
  const execution = await fixture();
  const text = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Region",
    type: "text",
  });
  const score = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Score",
    type: "number",
  });
  const reference = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related",
    type: "record",
    types: ["task"],
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [text, score, reference],
  });
  return { ...execution, text, score, reference };
}

const read = (entityId: string) => readObjectExtensions(context(), { objectKey: "task", entityId });

test("moved task replays keep workspace fields but deny receipts with former project fields", async () => {
  const { call, project, text } = await extensionsFixture();
  const repos = f.forActor(f.alice);
  const destination = await repos.projects.create({ name: "Destination" });
  const scoped = columnDefinition.parse({ id: crypto.randomUUID(), name: "Local", type: "text" });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: `project-task:${project.entityId}`,
    expectedSchemaVersion: 1,
    fields: [scoped],
  });
  const create = (id: string) => ({
    requestId: crypto.randomUUID(),
    records: [
      {
        projectId: project.entityId,
        title: "Move me",
        extensions: { expectedSchemaVersion: 2, expectedVersion: 0, set: { [id]: "Initial" } },
      },
    ],
  });
  const shared = create(text.id);
  const local = create(scoped.id);
  const first = await call("create_tasks", shared);
  const second = await call("create_tasks", local);
  const update = {
    requestId: crypto.randomUUID(),
    updates: [first, second].map(({ records }) => ({
      recordId: records[0]!.recordId,
      changes: {
        extensions: { expectedSchemaVersion: 2, expectedVersion: 1, set: { [text.id]: "Updated" } },
      },
    })),
  };
  const saved = await call("update_tasks", update);
  expect(saved.records[1]!.detail.extensions?.values).toEqual({
    [text.id]: "Updated",
    [scoped.id]: "Initial",
  });
  expect(await call("update_tasks", update)).toEqual(saved);
  for (const { recordId } of saved.records)
    await repos.tasks.move(recordId, project.entityId, destination.entityId, null);
  expect((await read(second.records[0]!.recordId)).values).toEqual({ [text.id]: "Updated" });
  expect(await call("create_tasks", shared)).toEqual(first);
  expect(await rejection(call("create_tasks", local))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call("update_tasks", update))).toBeInstanceOf(AccessDeniedError);
});

test("task scalar extensions create, patch, clear and replay without changing omitted fields", async () => {
  const { createTask, call, text, score } = await extensionsFixture();
  const input = {
    requestId: crypto.randomUUID(),
    title: "Extended task",
    priority: "high",
    extensions: {
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [text.id]: "North", [score.id]: 3 },
    },
  };
  const created = await createTask(input);
  expect(created.extensions).toEqual({
    schemaVersion: 1,
    version: 1,
    values: { [text.id]: "North", [score.id]: 3 },
  });
  expect(await createTask(input)).toEqual(created);
  const patched = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: created.id,
          changes: {
            extensions: {
              expectedSchemaVersion: 1,
              expectedVersion: 1,
              set: { [score.id]: 4 },
            },
          },
        },
      ],
    })
  ).records[0]!.detail;
  expect(patched).toMatchObject({
    title: "Extended task",
    priority: "high",
    extensions: {
      version: 2,
      values: { [text.id]: "North", [score.id]: 4 },
    },
  });
  expect(await createTask(input)).toEqual(created);
  expect((await read(created.id)).version).toBe(2);
  const cleared = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: created.id,
          changes: {
            extensions: { expectedSchemaVersion: 1, expectedVersion: 2, clear: [text.id] },
          },
        },
      ],
    })
  ).records[0]!.detail;
  expect(cleared.extensions).toEqual({
    schemaVersion: 1,
    version: 3,
    values: { [score.id]: 4 },
  });
  const native = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: created.id, changes: { status: "in_progress" } }],
    })
  ).records[0]!.detail;
  expect(native).not.toHaveProperty("extensions");
  expect((await read(created.id)).values).toEqual({ [score.id]: 4 });
  expect(await createTask({ title: "Native task" })).not.toHaveProperty("extensions");
});

test("the task handler rejects references before forwarding scalar inputs to the variant writer", async () => {
  const { project, reference, createTask } = await extensionsFixture();
  const target = await createTask({ title: "Target" });
  const writes = agentWrites(
    context(),
    { organizationId: f.orgA, userId: "alice" },
    {
      entityId: f.alice,
      name: "Alice",
      type: "human",
    },
  );
  const extensions = {
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [reference.id]: [target.id] },
  };
  expect(
    await rejection(
      writes.createTasks({
        requestId: crypto.randomUUID(),
        records: [{ projectId: project.entityId, title: "Rejected", extensions }],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      writes.updateTasks({
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: target.id,
            changes: {
              extensions: { expectedSchemaVersion: 1, expectedVersion: 0, clear: [reference.id] },
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("task extension writes reject reference and unknown fields without exposing existing references", async () => {
  const { createTask, call, text, reference } = await extensionsFixture();
  const target = await createTask({ title: "Reference target" });
  const task = await createTask({ title: "Task" });
  await f.forActor(f.alice).relations.patch({
    objectKey: "task",
    entityId: task.id,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    expectedValues: { [reference.id]: [] },
    set: { [reference.id]: [target.id] },
  });
  const updated = (
    await call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: task.id,
          changes: {
            extensions: {
              expectedSchemaVersion: 1,
              expectedVersion: 1,
              set: { [text.id]: "Visible scalar" },
            },
          },
        },
      ],
    })
  ).records[0]!.detail;
  expect(updated.extensions?.values).toEqual({ [text.id]: "Visible scalar" });
  for (const fieldId of [reference.id, f.alice, crypto.randomUUID()]) {
    const patches: WorkspaceApiRequest["input"][] = [
      { set: { [fieldId]: [target.id] } },
      { clear: [fieldId] },
    ];
    for (const patch of patches) {
      expect(
        await rejection(
          call("update_tasks", {
            requestId: crypto.randomUUID(),
            updates: [
              {
                recordId: task.id,
                changes: {
                  title: "Must roll back",
                  extensions: { expectedSchemaVersion: 1, expectedVersion: 2, ...patch },
                },
              },
            ],
          }),
        ),
      ).toBeInstanceOf(ValidationError);
    }
  }
  expect(detail("task", await call("get_records", { recordId: task.id })).title).toBe("Task");
  expect((await read(task.id)).values).toMatchObject({ [reference.id]: [{ entityId: target.id }] });
});

test("stale task extensions roll back native edits, moves, activity and all earlier batch writes", async () => {
  const { createTask, call, project, text } = await extensionsFixture();
  const first = await createTask({ title: "First" });
  const second = await createTask({
    title: "Second",
    extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [text.id]: "Saved" } },
  });
  const destination = await f.forActor(f.alice).projects.create({ name: "Destination" });
  const activity = await call("list_activity", { recordId: first.id });
  const changes = {
    title: "Must roll back",
    projectId: destination.entityId,
    extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [text.id]: "Stale" } },
  };
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: second.id, changes }],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: first.id,
            changes: {
              status: "completed",
              extensions: {
                expectedSchemaVersion: 1,
                expectedVersion: 0,
                set: { [text.id]: "Must roll back" },
              },
            },
          },
          { recordId: second.id, changes },
        ],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(detail("task", await call("get_records", { recordId: first.id })).status).toBe(
    "not_started",
  );
  expect(await read(first.id)).toMatchObject({ version: 0, values: {} });
  expect(await call("list_activity", { recordId: first.id })).toEqual(activity);
  expect(detail("task", await call("get_records", { recordId: second.id }))).toMatchObject({
    title: "Second",
    project: { id: project.entityId },
  });
  expect(await read(second.id)).toMatchObject({ version: 1, values: { [text.id]: "Saved" } });
  const batch = await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: first.id,
        changes: {
          extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [text.id]: "New" } },
        },
      },
      { recordId: second.id, changes: { status: "in_progress" } },
    ],
  });
  expect(batch.records[0]?.detail.extensions?.values).toEqual({ [text.id]: "New" });
  expect(batch.records[1]?.detail).not.toHaveProperty("extensions");
});

test("stale schema and creation revisions roll back tasks and customer follow-up links", async () => {
  const { createTask, call, text } = await extensionsFixture();
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
  const before = await call("list_tasks", {});
  const linkedBefore = await call("get_records", { recordId: company.entityId });
  const sources: WorkspaceApiRequest["input"][] = [{}, { sourceRecordId: company.entityId }];
  for (const source of sources) {
    for (const versions of [
      { expectedSchemaVersion: 2, expectedVersion: 0 },
      { expectedSchemaVersion: 1, expectedVersion: 1 },
    ]) {
      expect(
        await rejection(
          createTask({
            title: "Must not exist",
            ...source,
            extensions: { ...versions, set: { [text.id]: "New" } },
          }),
        ),
      ).toBeInstanceOf(ConflictError);
    }
  }
  expect(await call("list_tasks", {})).toEqual(before);
  expect(await call("get_records", { recordId: company.entityId })).toEqual(linkedBefore);
  const task = await createTask({ title: "Unchanged" });
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: task.id,
            changes: {
              title: "Must roll back",
              extensions: {
                expectedSchemaVersion: 2,
                expectedVersion: 0,
                set: { [text.id]: "Stale schema" },
              },
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(detail("task", await call("get_records", { recordId: task.id })).title).toBe("Unchanged");
  expect(await read(task.id)).toMatchObject({ version: 0, values: {} });
  const followUp = await createTask({
    title: "Follow up",
    sourceRecordId: company.entityId,
    extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [text.id]: "customer" } },
  });
  expect(followUp.extensions?.values).toEqual({ [text.id]: "customer" });
  expect(
    (await call("list_tasks", { sourceRecordId: company.entityId })).items.map(({ id }) => id),
  ).toEqual([followUp.id]);
});

test("extension-only task edits need owner edit access and replays need current task access", async () => {
  const { call, text } = await extensionsFixture();
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Shared" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Shared task" });
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.entityId,
        changes: {
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: 0,
            set: { [text.id]: "Shared" },
          },
        },
      },
    ],
  };
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  expect(await rejection(call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const saved = (await call("update_tasks", input)).records[0]!.detail;
  expect(saved.extensions?.version).toBe(1);
  expect((await call("update_tasks", input)).records[0]!.detail).toEqual(saved);
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect(await rejection(call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
  const outsider = f.forActor(f.outsider, f.orgB);
  const foreignProject = await outsider.projects.create({ name: "Other organization" });
  const foreignTask = await outsider.tasks.create({
    projectEntityId: foreignProject.entityId,
    title: "Foreign task",
  });
  expect(
    await rejection(
      call("update_tasks", {
        ...input,
        requestId: crypto.randomUUID(),
        updates: [{ ...input.updates[0], recordId: foreignTask.entityId }],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("invalid scalar patches roll back native changes and preserve extension values", async () => {
  const { createTask, call, text, score } = await extensionsFixture();
  const task = await createTask({
    title: "Unchanged",
    extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [text.id]: "Keep" } },
  });
  const patches: WorkspaceApiRequest["input"][] = [
    { set: { [score.id]: "Not a number" } },
    { set: { [text.id]: "Conflicting" }, clear: [text.id] },
    { clear: [text.id, text.id] },
  ];
  for (const patch of patches) {
    expect(
      await rejection(
        call("update_tasks", {
          requestId: crypto.randomUUID(),
          updates: [
            {
              recordId: task.id,
              changes: {
                title: "Must roll back",
                extensions: { expectedSchemaVersion: 1, expectedVersion: 1, ...patch },
              },
            },
          ],
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  }
  expect(detail("task", await call("get_records", { recordId: task.id })).title).toBe("Unchanged");
  expect(await read(task.id)).toMatchObject({ version: 1, values: { [text.id]: "Keep" } });
});

test("archived tasks reject extension-only edits without changing values", async () => {
  const { createTask, call, text } = await extensionsFixture();
  const task = await createTask({ title: "Archived" });
  await call("archive_records", {
    requestId: crypto.randomUUID(),
    recordIds: [task.id],
    archived: true,
  });
  expect(
    await rejection(
      call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: task.id,
            changes: {
              extensions: {
                expectedSchemaVersion: 1,
                expectedVersion: 0,
                set: { [text.id]: "Rejected" },
              },
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await read(task.id)).toMatchObject({ version: 0, values: {} });
});
