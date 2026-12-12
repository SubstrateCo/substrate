import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { ConflictError, ValidationError } from "../../../errors";
import {
  agentRequests,
  desktopDevices,
  messagingMessages,
  tasks,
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

test("Assigned work counts observations for review but only runs a standing instruction", async () => {
  const x = await subscriptionFixture(f);
  await f.db
    .update(userAgents)
    .set({ activity: "assigned" })
    .where(eq(userAgents.id, x.agent.agentId));
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Report when this changes.",
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Edited" });
  expect(await x.items()).toEqual([]);
  expect(await x.reload(watch)).toMatchObject({ eventsSkipped: 1, eventsMatched: 0 });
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
  const projectTasks = () =>
    f.db.select().from(tasks).where(eq(tasks.projectEntityId, x.project.entityId));
  return { ...x, execute, projectTasks };
}

test("Prepare permits private reports but defers a shared write until approval", async () => {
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
  expect(
    await rejection(
      x.execute("reply", {
        requestId: crypto.randomUUID(),
        body: "Draft.",
        to: { conversationId: channel.id },
        topLevel: true,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await alice.listMessages(channel.id)).toEqual([]);
  const result = await x.execute("create_task", {
    requestId: crypto.randomUUID(),
    projectId: x.project.entityId,
    title: "Follow up",
  });
  expect("pending" in result).toBe(true);
  expect(await x.projectTasks()).toHaveLength(1);
});

test("Act permits a private reply but a watch does not authorize creating a task", async () => {
  const x = await subscriptionTurn();
  await f.db.update(userAgents).set({ autonomy: "act" }).where(eq(userAgents.id, x.agent.agentId));
  expect(await x.execute("reply", { requestId: crypto.randomUUID(), body: "Done." })).toMatchObject(
    { tool: "reply" },
  );
  expect(
    await x.execute("create_task", {
      requestId: crypto.randomUUID(),
      projectId: x.project.entityId,
      title: "Follow up",
    }),
  ).toMatchObject({ tool: "create_task", pending: expect.anything() });
  expect(await x.projectTasks()).toHaveLength(1);
  expect(await f.db.select().from(agentRequests)).toEqual([
    expect.objectContaining({ kind: "proposal", status: "pending" }),
  ]);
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
