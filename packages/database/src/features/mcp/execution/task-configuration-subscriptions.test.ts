import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { variantMetadata, type VariantMetadata } from "@substrate/contracts/objects/variants";

import { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { agentSubscriptions, entityActivity } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { hostFixture } from "../../../testing/agent-work/host";
import type { CallOutput } from "../../../testing/agent-work/mcp";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { subscriptionEventBodies } from "../../agent-work/subscriptions/events/delivery";
import { bindObjectFields } from "../../agent-work/subscriptions/object-bindings";
import { createSubscription } from "../../agent-work/subscriptions/subscriptions";
import { expect, test } from "bun:test";
import { asc, eq } from "drizzle-orm";

const f = setupDatabase();
const execution = executionFixture(f);

async function configuredTasks() {
  const x = await execution.fixture();
  const human = f.forActor(f.alice);
  const owner = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  const {
    canEdit: _,
    revision,
    extensionSchemaVersion: _extensionSchemaVersion,
    catalogRevision: _catalogRevision,
    ...configuration
  } = await human.projects.taskConfiguration(x.project.entityId);
  const variant = {
    ...structuredClone(configuration.catalog.variants[0]!),
    id: crypto.randomUUID(),
    name: "Bug",
    lifecycleId: crypto.randomUUID(),
  };
  const opened = crypto.randomUUID();
  const triaged = crypto.randomUUID();
  const fixing = crypto.randomUUID();
  const done = crypto.randomUUID();
  const resolution = crypto.randomUUID();
  configuration.fields = [{ id: resolution, name: "Resolution", type: "text" }];
  variant.fields = [{ fieldId: resolution }];
  configuration.catalog.variants.push(variant);
  configuration.catalog.defaultVariantId = variant.id;
  configuration.layoutByVariant[variant.id] = configuration.layouts[0]!.id;
  configuration.catalog.lifecycles.push({
    id: variant.lifecycleId,
    name: "Bug lifecycle",
    initialStateId: opened,
    states: [
      { id: opened, name: "Reported", category: "not_started" },
      { id: triaged, name: "Triaged", category: "not_started" },
      { id: fixing, name: "Fixing", category: "in_progress" },
      { id: done, name: "Resolved", category: "completed", requiredFieldIds: [resolution] },
    ],
    transitions: [
      { from: opened, to: triaged },
      { from: triaged, to: fixing },
      { from: fixing, to: done, requiredFieldIds: [resolution] },
    ],
  });
  await human.projects.publishTaskConfiguration(x.project.entityId, {
    ...configuration,
    expectedRevision: revision,
  });
  const task = await human.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Repair export",
  });
  // Unlike executionFixture.call, this is a model/host call, not executeOwnerInstruction.
  const turn = await execution.contextFor(x.identity, execution.turn);
  async function call<K extends ServerToolName, const Input extends WorkspaceApiRequest["input"]>(
    tool: K,
    input: Input,
  ) {
    const { result } = await executeAgentTool(
      f.db,
      { ...x.identity, installationId: execution.turn.installationId },
      tool,
      input,
      turn,
    );
    if ("pending" in result) throw new Error(`${tool} unexpectedly requires approval`);
    // SAFETY: execution and this parse use the output schema registered for the same tool K.
    return mcpTools[tool].output.parse(result.output) as CallOutput<K, Input>;
  }
  const metadata = async () =>
    variantMetadata.parse(
      (await call("get_records", { recordId: task.entityId, includeMetadata: true })).metadata
        ?.variants,
    );
  const stateWrite = (current: VariantMetadata, stateId: string) => ({
    stateId,
    expectedRevision: current.revision,
    expectedVersion: current.selection!.version,
  });
  const watcher = await hostFixture(f, "Configured workflow");
  const statusWatcher = await watcher.sibling("Status subscription");
  async function subscribe(agent: { agentId: string; actorId: string }, progress = false) {
    return (
      await watcher.run((db) =>
        createSubscription(
          db,
          {
            kind: "harness",
            organizationId: f.orgA,
            userAgentId: agent.agentId,
            agentActorEntityId: agent.actorId,
            ownerUserId: "alice",
          },
          {
            scope: "container",
            recordId: x.project.entityId,
            groups: progress ? ["progress"] : ["content"],
            standing: true,
            instructions: "Review the matching task change.",
          },
          "owner",
        ),
      )
    ).subscription;
  }
  const workflow = await subscribe(watcher.agent);
  const status = await subscribe(statusWatcher, true);
  const binding = {
    definitionId: "task",
    expectedRevision: 0,
    fields: [],
    variant: {
      scopeId: x.project.entityId,
      variantId: variant.id,
      expectedRevision: (await metadata()).revision,
      fromStateId: opened,
      toStateId: triaged,
    },
  };
  await bindObjectFields(owner, workflow.id, binding);
  const snapshot = async () => ({
    record: await call("get_records", { recordId: task.entityId, includeMetadata: true }),
    activity: await f.db.select().from(entityActivity).orderBy(asc(entityActivity.id)),
    subscriptions: await f.db.select().from(agentSubscriptions).orderBy(asc(agentSubscriptions.id)),
    work: await watcher.items(),
  });
  return {
    ...x,
    human,
    owner,
    task,
    call,
    turn,
    metadata,
    stateWrite,
    watcher,
    workflow,
    status,
    subscribe,
    binding,
    snapshot,
    opened,
    triaged,
    fixing,
    done,
  };
}

for (const writer of ["agent", "human"] as const) {
  test(`${writer} configured task edits deliver authorized workflow and status subscription work exactly once`, async () => {
    const x = await configuredTasks();
    if (writer === "agent") {
      const self = await x.subscribe({ agentId: x.agentId, actorId: x.actor.entityId });
      await bindObjectFields(x.owner, self.id, x.binding);
    }
    const actorEntityId = writer === "agent" ? x.actor.entityId : f.alice;
    const change = async (stateId: string, extra: WorkspaceApiRequest["input"] = {}) => {
      const changes = {
        variant: x.stateWrite(await x.metadata(), stateId),
        ...extra,
      };
      if (writer === "human") return x.human.tasks.update(x.task.entityId, changes);
      return x.call("update_tasks", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: x.task.entityId, changes }],
      });
    };

    // Neither a forbidden edge nor a required-field failure may leave ghost work.
    const initial = await x.snapshot();
    expect(await rejection(change(x.fixing, { title: "Illegal jump" }))).toBeInstanceOf(
      ValidationError,
    );
    expect(await x.snapshot()).toEqual(initial);

    const request = {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: x.task.entityId,
          changes: { variant: x.stateWrite(await x.metadata(), x.triaged) },
        },
      ],
    };
    const result =
      writer === "agent"
        ? (await x.call("update_tasks", request)).records[0]!.detail
        : await x.human.tasks.update(x.task.entityId, request.updates[0]!.changes);
    expect(result.status).toBe("not_started");
    expect((await x.metadata()).selection?.stateId).toBe(x.triaged);
    let items = (await x.watcher.items()).filter((item) => item.source === "subscription_event");
    expect(items).toHaveLength(1);
    const workflowItem = items[0]!;
    if (workflowItem.sourceRef.source !== "subscription_event")
      throw new Error("Expected workflow event");
    expect(workflowItem).toMatchObject({
      userAgentId: x.watcher.agent.agentId,
      status: "pending",
      agentHops: writer === "agent" ? 1 : 0,
      sourceRef: { subscriptionId: x.workflow.id },
    });
    expect(workflowItem.sourceRef.activityIds).toHaveLength(1);
    const [event] = await f.db
      .select()
      .from(entityActivity)
      .where(eq(entityActivity.id, workflowItem.sourceRef.activityIds[0]!));
    expect(event).toMatchObject({ entityId: x.task.entityId, actorEntityId });
    const body = (await subscriptionEventBodies(f.db, items)).get(workflowItem.id);
    expect(body).toContain(x.task.entityId);
    expect(body).toContain("owner authorized this standing instruction");
    if (writer === "agent") {
      expect(workflowItem.goalTurnId).toBe(x.turn.turnId);
      const committed = await x.snapshot();
      expect(result).toEqual((await x.call("update_tasks", request)).records[0]!.detail);
      expect(await x.snapshot()).toEqual(committed);
    }

    await change(x.fixing);
    expect((await x.metadata()).selection?.stateId).toBe(x.fixing);
    items = (await x.watcher.items()).filter((item) => item.source === "subscription_event");
    expect(items).toHaveLength(2);
    const statusItem = items.find(
      (item) =>
        item.sourceRef.source === "subscription_event" &&
        item.sourceRef.subscriptionId === x.status.id,
    )!;
    expect(statusItem).toMatchObject({
      status: "pending",
      agentHops: writer === "agent" ? 1 : 0,
      sourceRef: { subscriptionId: x.status.id },
    });
    if (statusItem.sourceRef.source !== "subscription_event")
      throw new Error("Expected status event");
    const [statusEvent] = await f.db
      .select()
      .from(entityActivity)
      .where(eq(entityActivity.id, statusItem.sourceRef.activityIds[0]!));
    expect(statusEvent).toMatchObject({
      entityId: x.task.entityId,
      actorEntityId,
      action: "status_changed",
    });
    const beforeRequired = await x.snapshot();
    expect(await rejection(change(x.done, { title: "Missing resolution" }))).toBeInstanceOf(
      ValidationError,
    );
    expect(await x.snapshot()).toEqual(beforeRequired);
    const subscriptions = beforeRequired.subscriptions;
    expect(subscriptions.find((row) => row.id === x.workflow.id)?.eventsMatched).toBe(1);
    expect(subscriptions.find((row) => row.id === x.status.id)?.eventsMatched).toBe(1);
    if (writer === "agent")
      expect(subscriptions.find((row) => row.userAgentId === x.agentId)?.eventsMatched).toBe(0);
    const claimed = await x.watcher.claim({}, new Date(Date.now() + 70_000));
    expect(claimed).toHaveLength(2);
    for (const item of items) {
      const saved = await x.watcher.itemRow(item.id);
      expect(claimed.some(({ turn }) => turn.id === saved.turnId)).toBe(true);
    }
    expect(await x.watcher.claim({}, new Date(Date.now() + 70_000))).toEqual([]);
  });
}
