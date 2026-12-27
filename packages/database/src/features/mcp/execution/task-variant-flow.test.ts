import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { columnDefinition } from "@substrate/contracts/objects/fields";
import {
  variantCatalog,
  variantMetadata,
  type VariantMetadata,
} from "@substrate/contracts/objects/variants";
import { taskStatusLabels, taskStatusValues } from "@substrate/contracts/tasks";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { agentSubscriptions, entityActivity } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { hostFixture } from "../../../testing/agent-work/host";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { subscriptionEventBodies } from "../../agent-work/subscriptions/events/delivery";
import { bindObjectFields } from "../../agent-work/subscriptions/object-bindings";
import { createSubscription } from "../../agent-work/subscriptions/subscriptions";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { publishVariantCatalog } from "../../objects/variants/catalog";
import { updateTask } from "../../tasks/commands";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { fixture } = executionFixture(f);
const context = (actorEntityId = f.alice, userId = "alice") =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId });

function selection(metadata: VariantMetadata) {
  if (!metadata.selection) throw new Error("Expected a persisted task variant selection.");
  return metadata.selection;
}

async function bugFixture() {
  const x = await fixture();
  const metadata = async (recordId: string) =>
    variantMetadata.parse(
      (await x.call("get_records", { recordId, includeMetadata: true })).metadata?.variants,
    );
  const defaultVariantId = crypto.randomUUID();
  const defaultLifecycleId = crypto.randomUUID();
  const defaultStates = taskStatusValues.map((category) => ({
    id: crypto.randomUUID(),
    name: taskStatusLabels[category],
    category,
  }));
  const severity = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Severity",
    type: "text",
  });
  const resolution = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Resolution",
    type: "text",
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [severity, resolution],
  });
  const bugId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const opened = crypto.randomUUID();
  const triaged = crypto.randomUUID();
  const fixing = crypto.randomUUID();
  const done = crypto.randomUUID();
  const catalog = variantCatalog.parse({
    defaultVariantId,
    variants: [
      { id: defaultVariantId, name: "Task", fields: [], lifecycleId: defaultLifecycleId },
      {
        id: bugId,
        name: "Bug",
        fields: [{ fieldId: severity.id, required: true }, { fieldId: resolution.id }],
        lifecycleId,
      },
    ],
    lifecycles: [
      {
        id: defaultLifecycleId,
        name: "Task lifecycle",
        initialStateId: defaultStates[0]!.id,
        states: defaultStates,
      },
      {
        id: lifecycleId,
        name: "Bug lifecycle",
        initialStateId: opened,
        states: [
          { id: opened, name: "Reported", category: "not_started" },
          { id: triaged, name: "Triaged", category: "not_started" },
          { id: fixing, name: "Fixing", category: "in_progress" },
          {
            id: done,
            name: "Resolved",
            category: "completed",
            requiredFieldIds: [resolution.id],
          },
        ],
        transitions: [
          { from: opened, to: triaged },
          { from: triaged, to: fixing },
          { from: fixing, to: done, requiredFieldIds: [resolution.id] },
        ],
      },
    ],
  });
  await publishVariantCatalog(
    context(),
    { objectKey: "task", scopeId: x.project.entityId },
    0,
    catalog,
  );
  const configured = await metadata(x.project.entityId);
  const createBug = (input: WorkspaceApiRequest["input"] = {}) =>
    x.createTask({
      title: "Repair export",
      variant: { variantId: bugId, expectedRevision: configured.revision, expectedVersion: 0 },
      extensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 0,
        set: { [severity.id]: "High" },
      },
      ...input,
    });
  const stateWrite = (current: VariantMetadata, stateId: string) => ({
    stateId,
    expectedRevision: current.revision,
    expectedVersion: selection(current).version,
  });
  const snapshot = async (taskId: string) => ({
    record: await x.call("get_records", { recordId: taskId, includeMetadata: true }),
    activity: await x.call("list_activity", { recordId: taskId }),
  });
  return {
    ...x,
    catalog,
    metadata,
    snapshot,
    createBug,
    stateWrite,
    severity,
    resolution,
    bugId,
    opened,
    triaged,
    fixing,
    done,
  };
}

test("a server-provisioned project default selects Task and exposes its lifecycle through MCP", async () => {
  const x = await bugFixture();
  const project = await x.call("get_records", {
    recordId: x.project.entityId,
    includeMetadata: true,
  });
  const configured = variantMetadata.parse(project.metadata?.variants);
  const defaultVariant = configured.catalog.variants.find(
    ({ id }) => id === configured.catalog.defaultVariantId,
  );
  expect(defaultVariant).toMatchObject({ name: "Task", fields: [] });
  const lifecycle = configured.catalog.lifecycles.find(
    ({ id }) => id === defaultVariant?.lifecycleId,
  );
  expect(lifecycle?.states.map(({ category }) => category).sort()).toEqual(
    [...taskStatusValues].sort(),
  );
  const task = await x.createTask({ title: "Ordinary task" });
  const read = await x.call("get_records", { recordId: task.id, includeMetadata: true });
  const initial = variantMetadata.parse(read.metadata?.variants);
  expect(selection(initial)).toMatchObject({
    variantId: configured.catalog.defaultVariantId,
    stateId: lifecycle?.initialStateId,
    revision: configured.revision,
  });
  expect(detail("task", read).status).toBe("not_started");
  await x.call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.id,
        changes: {
          variant: x.stateWrite(
            initial,
            lifecycle!.states.find(({ category }) => category === "completed")!.id,
          ),
        },
      },
    ],
  });
  const completed = await x.call("get_records", { recordId: task.id, includeMetadata: true });
  const final = variantMetadata.parse(completed.metadata?.variants);
  expect(selection(final).stateId).toBe(
    lifecycle?.states.find(({ category }) => category === "completed")?.id,
  );
  expect(detail("task", completed).status).toBe("completed");
});

test("Bug creation, transitions and replay preserve required extensions and roll back invalid writes", async () => {
  const x = await bugFixture();
  expect((await x.metadata(x.project.entityId)).catalog).toEqual(x.catalog);
  const beforeCreate = await x.call("list_tasks", { projectId: x.project.entityId });
  expect(
    await rejection(
      x.createTask({
        title: "Missing severity",
        variant: { variantId: x.bugId, expectedRevision: 1, expectedVersion: 0 },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await x.call("list_tasks", { projectId: x.project.entityId })).toEqual(beforeCreate);
  const createInput = { requestId: crypto.randomUUID() };
  const task = await x.createBug(createInput);
  const created = await x.snapshot(task.id);
  expect(selection(await x.metadata(task.id))).toMatchObject({
    variantId: x.bugId,
    stateId: x.opened,
    revision: 1,
  });
  expect(task.extensions?.values).toEqual({ [x.severity.id]: "High" });
  expect(await x.createBug(createInput)).toEqual(task);
  expect(await x.snapshot(task.id)).toEqual(created);

  const invalidChanges: WorkspaceApiRequest["input"][] = [
    {
      title: "Must roll back",
      variant: x.stateWrite(await x.metadata(task.id), x.done),
      extensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 1,
        set: { [x.severity.id]: "Low", [x.resolution.id]: "Not a legal jump" },
      },
    },
    {
      title: "Must roll back",
      extensions: { expectedSchemaVersion: 1, expectedVersion: 1, clear: [x.severity.id] },
    },
    { title: "Must roll back", status: "completed" },
  ];
  for (const changes of invalidChanges) {
    expect(
      await rejection(
        x.call("update_tasks", {
          requestId: crypto.randomUUID(),
          updates: [{ recordId: task.id, changes }],
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(await x.snapshot(task.id)).toEqual(created);
  }
  for (const version of [
    { expectedRevision: 0, expectedVersion: selection(await x.metadata(task.id)).version },
    { expectedRevision: 1, expectedVersion: 0 },
  ]) {
    expect(
      await rejection(
        x.call("update_tasks", {
          requestId: crypto.randomUUID(),
          updates: [
            {
              recordId: task.id,
              changes: {
                title: "Stale write",
                variant: { ...version, stateId: x.triaged },
              },
            },
          ],
        }),
      ),
    ).toBeInstanceOf(ConflictError);
    expect(await x.snapshot(task.id)).toEqual(created);
  }

  expect((await x.metadata(task.id)).availableStateIds).toContain(x.triaged);
  expect((await x.metadata(task.id)).availableStateIds).not.toContain(x.done);
  const transition = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.id,
        changes: { variant: x.stateWrite(await x.metadata(task.id), x.triaged) },
      },
    ],
  };
  const triaged = (await x.call("update_tasks", transition)).records[0]!.detail;
  expect(triaged.status).toBe("not_started");
  expect(selection(await x.metadata(task.id))).toMatchObject({
    stateId: x.triaged,
    version: selection(variantMetadata.parse(created.record.metadata?.variants)).version + 1,
  });
  const afterTriage = await x.snapshot(task.id);
  expect((await x.call("update_tasks", transition)).records[0]!.detail).toEqual(triaged);
  expect(await x.snapshot(task.id)).toEqual(afterTriage);
  await x.call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.id,
        changes: { variant: x.stateWrite(await x.metadata(task.id), x.fixing) },
      },
    ],
  });
  const beforeResolution = await x.snapshot(task.id);
  expect(
    await rejection(
      x.call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: task.id,
            changes: {
              title: "Missing resolution",
              variant: x.stateWrite(await x.metadata(task.id), x.done),
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await x.snapshot(task.id)).toEqual(beforeResolution);
  const resolved = (
    await x.call("update_tasks", {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: task.id,
          changes: {
            variant: x.stateWrite(await x.metadata(task.id), x.done),
            extensions: {
              expectedSchemaVersion: 1,
              expectedVersion: 1,
              set: { [x.resolution.id]: "Fixed export encoding" },
            },
          },
        },
      ],
    })
  ).records[0]!.detail;
  expect(resolved).toMatchObject({
    status: "completed",
    extensions: { values: { [x.severity.id]: "High", [x.resolution.id]: "Fixed export encoding" } },
  });
  const final = await x.snapshot(task.id);
  expect(
    await rejection(
      x.call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: task.id,
            changes: {
              title: "Clear required state value",
              extensions: {
                expectedSchemaVersion: 1,
                expectedVersion: 2,
                clear: [x.resolution.id],
              },
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await x.snapshot(task.id)).toEqual(final);
  expect(await x.createBug(createInput)).toEqual(task);
  expect(await x.snapshot(task.id)).toEqual(final);
});

test("variant writes require edit access and replay rechecks current access and organization", async () => {
  const x = await bugFixture();
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Bob's bugs" });
  await publishVariantCatalog(
    context(f.bob, "bob"),
    { objectKey: "task", scopeId: project.entityId },
    0,
    x.catalog,
  );
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const task = await x.createBug({ projectId: project.entityId });
  const before = await x.snapshot(task.id);
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.id,
        changes: { variant: x.stateWrite(await x.metadata(task.id), x.triaged) },
      },
    ],
  };
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  expect(await rejection(x.call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
  expect(await x.snapshot(task.id)).toEqual(before);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const saved = (await x.call("update_tasks", input)).records[0]!.detail;
  expect((await x.call("update_tasks", input)).records[0]!.detail).toEqual(saved);
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect(await rejection(x.call("update_tasks", input))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(x.metadata(task.id))).toBeInstanceOf(AccessDeniedError);
  const outsider = f.forActor(f.outsider, f.orgB);
  const foreignProject = await outsider.projects.create({ name: "Other workspace" });
  const foreign = await outsider.tasks.create({
    projectEntityId: foreignProject.entityId,
    title: "Private bug",
  });
  expect(await rejection(x.metadata(foreign.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      x.call("update_tasks", {
        ...input,
        requestId: crypto.randomUUID(),
        updates: [{ ...input.updates[0], recordId: foreign.entityId }],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("one exact same-category Bug transition delivers one authorized subscription work item", async () => {
  const x = await bugFixture();
  const watcher = await hostFixture(f, "Variant watcher");
  const task = await x.createBug();
  const { subscription: watch } = await watcher.run((db) =>
    createSubscription(
      db,
      {
        kind: "harness",
        organizationId: f.orgA,
        userAgentId: watcher.agent.agentId,
        agentActorEntityId: watcher.agent.actorId,
        ownerUserId: "alice",
      },
      {
        scope: "container",
        recordId: x.project.entityId,
        groups: ["content"],
        instructions: "Report high severity Bugs when they move from Reported to Triaged.",
      },
      "owner",
    ),
  );
  const reload = async () =>
    (await f.db.select().from(agentSubscriptions).where(eq(agentSubscriptions.id, watch.id)))[0]!;
  const deliveries = async () =>
    (await watcher.items()).filter((item) => item.source === "subscription_event");
  await bindObjectFields(context(), watch.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: x.severity.id, type: "text" }],
    conditions: [{ fieldId: x.severity.id, operator: "current_equals", value: "High" }],
    variant: {
      scopeId: x.project.entityId,
      variantId: x.bugId,
      expectedRevision: 1,
      fromStateId: x.opened,
      toStateId: x.triaged,
    },
  });
  const beforeInvalid = await x.snapshot(task.id);
  expect(
    await rejection(
      x.call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [
          {
            recordId: task.id,
            changes: {
              title: "Must not wake the watcher",
              variant: x.stateWrite(await x.metadata(task.id), x.triaged),
              extensions: { expectedSchemaVersion: 1, expectedVersion: 1, clear: [x.severity.id] },
            },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await x.snapshot(task.id)).toEqual(beforeInvalid);
  await updateTask(context(), task.id, { title: "Investigate export" });
  const low = await x.createBug();
  await x.call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: low.id,
        changes: {
          variant: x.stateWrite(await x.metadata(low.id), x.triaged),
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: 1,
            set: { [x.severity.id]: "Low" },
          },
        },
      },
    ],
  });
  expect(selection(await x.metadata(low.id)).stateId).toBe(x.triaged);
  const ordinary = await x.createTask({ title: "Not a Bug" });
  const ordinaryMetadata = await x.metadata(ordinary.id);
  const ordinaryVariant = ordinaryMetadata.catalog.variants.find(
    ({ id }) => id === selection(ordinaryMetadata).variantId,
  )!;
  const ordinaryLifecycle = ordinaryMetadata.catalog.lifecycles.find(
    ({ id }) => id === ordinaryVariant.lifecycleId,
  )!;
  await updateTask(context(), ordinary.id, {
    variant: x.stateWrite(
      ordinaryMetadata,
      ordinaryLifecycle.states.find(({ category }) => category === "in_progress")!.id,
    ),
  });
  expect(await deliveries()).toEqual([]);
  expect((await reload()).eventsMatched).toBe(0);
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.id,
        changes: { variant: x.stateWrite(await x.metadata(task.id), x.triaged) },
      },
    ],
  };
  const result = (await x.call("update_tasks", input)).records[0]!.detail;
  expect(result.status).toBe("not_started");
  expect(selection(await x.metadata(task.id)).stateId).toBe(x.triaged);
  const items = await deliveries();
  expect(items).toHaveLength(1);
  const item = items[0]!;
  if (item.sourceRef.source !== "subscription_event")
    throw new Error("Expected subscription work.");
  expect(item).toMatchObject({
    status: "pending",
    userAgentId: watcher.agent.agentId,
    sourceRef: { subscriptionId: watch.id },
  });
  expect(item.sourceRef.activityIds).toHaveLength(1);
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.id, item.sourceRef.activityIds[0]!));
  expect(audit?.entityId).toBe(task.id);
  const body = (await subscriptionEventBodies(f.db, items)).get(item.id);
  expect(body).toContain(task.id);
  expect(body).toContain(watch.instructions);
  expect(body).not.toContain(ordinary.id);
  expect((await x.call("update_tasks", input)).records[0]!.detail).toEqual(result);
  await updateTask(context(), task.id, { title: "Triaged export" });
  await x.call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.id,
        changes: { variant: x.stateWrite(await x.metadata(task.id), x.fixing) },
      },
    ],
  });
  expect((await reload()).eventsMatched).toBe(1);
  expect(await deliveries()).toEqual(items);
  const claimed = await watcher.claim({}, new Date(Date.now() + 70_000));
  expect(claimed).toHaveLength(1);
  expect((await watcher.itemRow(item.id)).turnId).toBe(claimed[0]!.turn.id);
  expect(await watcher.claim({}, new Date(Date.now() + 70_000))).toEqual([]);
});
