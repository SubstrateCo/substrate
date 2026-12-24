import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { AccessDeniedError, ConflictError } from "../../../errors";
import {
  agentRequests,
  desktopDevices,
  messagingMessages,
  workspaceTasks,
  userAgents,
} from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { createAgentRepository } from "../../agents/repository";
import { startTurn } from "../host/lifecycle/lifecycle";
import { updateSubscription } from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a paused standing instruction keeps its obligation, but a new brief invalidates a claim", async () => {
  const x = await subscriptionFixture(f);
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    standing: true,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Report title changes.",
  });
  await x.alice.tasks.update(x.task.entityId, { title: "New title" });
  const due = new Date(Date.now() + 600_000);
  const paused = await x.run((tx) => updateSubscription(tx, watch, { paused: true }, "owner"));
  expect(await x.claim({}, due)).toEqual([]);
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);
  const active = await x.run((tx) => updateSubscription(tx, paused, { paused: false }, "owner"));
  const [claim] = await x.claim({}, due);
  expect(claim).toBeDefined();
  await x.run((tx) =>
    updateSubscription(tx, active, { instructions: "Only report completions." }, "owner"),
  );
  const result = await rejection(
    x.run((tx) => startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] })),
  );
  expect(result).toBeInstanceOf(ConflictError);
  expect(await x.claim({}, due)).toEqual([]);
});

test("saved watches and standing instructions run with proactive assistance off", async () => {
  const x = await subscriptionFixture(f);
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Report when this changes.",
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Edited" });
  expect(await x.reload(watch)).toMatchObject({ eventsSkipped: 0, eventsMatched: 1 });
  const other = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Next" });
  const approved = await x.subscribe({
    scope: "record",
    recordId: other.entityId,
    instructions: watch.instructions,
    standing: true,
    groups: ["content"],
  });
  await x.alice.tasks.update(other.entityId, { title: "Approved edit" });
  const claims = await x.claim({}, new Date(Date.now() + 600_000));
  expect(claims.flatMap((row) => row.items.map((item) => item.sourceRef))).toEqual([
    expect.objectContaining({ subscriptionId: watch.id }),
    expect.objectContaining({ subscriptionId: approved.id }),
  ]);
});

test("a paused device does not replay observations on resume", async () => {
  const x = await subscriptionFixture(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "Watch it." });
  const pause = (backgroundPaused: boolean) =>
    f.db
      .update(desktopDevices)
      .set({ backgroundPaused })
      .where(eq(desktopDevices.id, x.identity.deviceId));
  await pause(true);
  await x.alice.tasks.update(x.task.entityId, { title: "While paused" });
  await pause(false);
  expect(await x.items()).toEqual([]);
  await x.alice.tasks.update(x.task.entityId, { title: "After resume" });
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ activityIds: [expect.any(String)] }),
  ]);
});

test("device pause drops queued observations but resumes a standing instruction once", async () => {
  const x = await subscriptionFixture(f);
  const pause = (backgroundPaused: boolean) =>
    x.run((tx) =>
      createAgentRepository(tx, "alice", undefined, f.orgA).saveTriggers({
        agentId: x.agent.agentId,
        deviceId: x.identity.deviceId,
        backgroundPaused,
      }),
    );
  await x.subscribe({ scope: "container", recordId: x.task.entityId, instructions: "Observe." });
  const required = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    standing: true,
    groups: ["content"],
    instructions: "Report changes.",
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Before pause" });
  expect(await x.items()).toHaveLength(2);
  await pause(true);
  await x.alice.tasks.update(x.task.entityId, { title: "During pause" });
  const due = new Date(Date.now() + 600_000);
  expect(await x.claim({}, due)).toEqual([]);
  await pause(false);
  const claims = await x.claim({}, due);
  expect(claims.flatMap((claim) => claim.items.map((item) => item.sourceRef))).toEqual([
    expect.objectContaining({
      subscriptionId: required.id,
      activityIds: [expect.any(String), expect.any(String)],
    }),
  ]);
});

async function subscriptionTurn() {
  const x = await subscriptionFixture(f);
  const root = await f.messaging("alice").sendMessage(x.dm.id, "Reports here");
  const destination = { conversationId: x.dm.id, threadId: root.id };
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch it.",
    destination,
  });
  const turn = await x.turn({ ...x.turnIn(subscription), destination });
  const execute = async (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    (
      await executeAgentTool(
        f.db,
        { ...x.agentIdentity, installationId: x.agent.identity.installationId },
        tool,
        input,
        turn,
      )
    ).result;
  const tasks = workspaceTasks(f.orgA);
  const projectTasks = () =>
    f.db.select().from(tasks).where(eq(tasks.projectEntityId, x.project.entityId));
  return { ...x, execute, projectTasks };
}

test("a live watch cannot publish after its agent loses the watched app", async () => {
  const x = await subscriptionTurn();
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tasks"] })
    .where(eq(userAgents.id, x.agent.agentId));
  const reply = { requestId: crypto.randomUUID(), body: "Task report" };
  expect(await rejection(x.execute("reply", reply))).toBeInstanceOf(AccessDeniedError);
  expect(
    await f.db
      .select()
      .from(messagingMessages)
      .where(eq(messagingMessages.authorActorEntityId, x.agent.actorId)),
  ).toEqual([]);
});

test("a saved watch can report privately, publish in an accessible channel and file a task", async () => {
  const x = await subscriptionTurn();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "launch" });
  await x.execute("reply", { requestId: crypto.randomUUID(), body: "Draft." });
  expect(
    await f.db
      .select({ conversationId: messagingMessages.conversationId, body: messagingMessages.body })
      .from(messagingMessages)
      .where(eq(messagingMessages.authorActorEntityId, x.agent.actorId)),
  ).toEqual([{ conversationId: x.dm.id, body: "Draft." }]);
  const published = await x.execute("reply", {
    requestId: crypto.randomUUID(),
    body: "Channel report.",
    to: { conversationId: channel.id },
    topLevel: true,
  });
  expect(published).toMatchObject({
    output: { conversationId: channel.id, threadId: null },
  });
  expect(
    await f.db
      .select({
        body: messagingMessages.body,
        authorActorEntityId: messagingMessages.authorActorEntityId,
        threadId: messagingMessages.threadId,
      })
      .from(messagingMessages)
      .where(eq(messagingMessages.conversationId, channel.id)),
  ).toEqual([{ body: "Channel report.", authorActorEntityId: x.agent.actorId, threadId: null }]);
  const result = await x.execute("create_tasks", {
    requestId: crypto.randomUUID(),
    records: [{ projectId: x.project.entityId, title: "Follow up" }],
  });
  expect("output" in result).toBe(true);
  expect(await x.projectTasks()).toHaveLength(2);
});

test("a watch can create tasks with proactive assistance off", async () => {
  const x = await subscriptionTurn();
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  expect(await x.execute("reply", { requestId: crypto.randomUUID(), body: "Done." })).toMatchObject(
    { tool: "reply" },
  );
  expect(
    await x.execute("create_tasks", {
      requestId: crypto.randomUUID(),
      records: [{ projectId: x.project.entityId, title: "Follow up" }],
    }),
  ).toMatchObject({ tool: "create_tasks", output: expect.anything() });
  expect(await x.projectTasks()).toHaveLength(2);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("a deletion in a subscription turn still waits for the owner", async () => {
  const x = await subscriptionTurn();
  const result = await x.execute("delete_records", {
    requestId: crypto.randomUUID(),
    recordType: "task",
    recordIds: [x.task.entityId],
  });
  expect("pending" in result).toBe(true);
  expect(await x.projectTasks()).toHaveLength(1);
  const [proposal] = await f.db.select().from(agentRequests);
  expect(proposal).toMatchObject({ kind: "proposal", status: "pending" });
});
