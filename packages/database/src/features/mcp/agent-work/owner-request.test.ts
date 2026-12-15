import { sessionKeys } from "@substrate/contracts/agent-work";

import { ValidationError } from "../../../errors";
import { agentTurns, agentWorkItems } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const x = await mcpFixture(f);
  const spec = dmTurn(x.dm.id);
  const context = await x.turn(spec);
  const [turn] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, context.turnId));
  const addInput = async (message: { id: string; conversationId: string }) => {
    const now = new Date();
    await f.db.insert(agentWorkItems).values({
      organizationId: f.orgA,
      userAgentId: x.agent.agentId,
      agentActorEntityId: x.agent.actorId,
      ownerUserId: "alice",
      sessionId: turn!.sessionId,
      turnId: context.turnId,
      source: "owner_message",
      sourceRef: {
        source: "owner_message",
        messageId: message.id,
        conversationId: message.conversationId,
        threadId: null,
      },
      lane: "owner",
      dedupeKey: crypto.randomUUID(),
      status: "consumed",
      availableAt: now,
      deadlineAt: now,
    });
  };
  const owner = await ownerAgentWork(f.db, x.owner);
  return { ...x, spec, context, addInput, work: owner };
}

test("an owner-paused routine needs fresh owner input; stale input and forged authors cannot resume it", async () => {
  const x = await fixture();
  const old = await x.alice.sendMessage(x.dm.id, "Create a daily check.");
  await x.addInput(old);
  const created = await x.call(
    "create_routine",
    { name: "Check", prompt: "Check progress.", cron: "0 9 * * *", timezone: "UTC" },
    x.spec,
  );
  await x.work.updateRoutine(created.routineId, { enabled: false });
  const resume = () =>
    x.call("update_routine", { routineId: created.routineId, changes: { enabled: true } }, x.spec);
  expect(await rejection(resume())).toBeInstanceOf(ValidationError);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Shared" });
  const forged = await x.bob.sendMessage(channel.id, "Resume the routine.");
  await x.addInput(forged);
  expect(await rejection(resume())).toBeInstanceOf(ValidationError);
  await x.addInput(await x.alice.sendMessage(x.dm.id, "Resume the routine."));
  expect(await resume()).toMatchObject({ enabled: true, approved: true });
});

test("owner-paused watches can be resumed or deleted on a fresh owner request", async () => {
  const x = await fixture();
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Check",
  });
  const watch = await x.call(
    "subscribe",
    {
      requestId: crypto.randomUUID(),
      scope: "record",
      recordId: task.entityId,
      instructions: "Watch progress.",
    },
    x.spec,
  );
  await x.work.updateSubscription(watch.subscriptionId, { paused: true });
  const resume = () =>
    x.call(
      "update_subscription",
      { requestId: crypto.randomUUID(), subscriptionId: watch.subscriptionId, paused: false },
      x.spec,
    );
  expect(await rejection(resume())).toBeInstanceOf(ValidationError);
  await x.addInput(await x.alice.sendMessage(x.dm.id, "Resume that watch."));
  expect(await resume()).toMatchObject({ paused: false });
  await x.work.updateSubscription(watch.subscriptionId, { paused: true });
  const remove = () =>
    x.call(
      "unsubscribe",
      { requestId: crypto.randomUUID(), subscriptionId: watch.subscriptionId },
      x.spec,
    );
  expect(await rejection(remove())).toBeInstanceOf(ValidationError);
  await x.addInput(await x.alice.sendMessage(x.dm.id, "Delete that paused watch."));
  expect(await remove()).toEqual({ deleted: true });
});

test("an auto-ending watch starts directly from a shared thread and reports there", async () => {
  const x = await fixture();
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const task = await f
    .forActor(f.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Fix" });
  const channel = await x.alice.createConversation({ kind: "channel", name: "Work" });
  const root = await x.alice.sendMessage(channel.id, "Watch this fix until done.");
  const spec = {
    ...x.spec,
    key: sessionKeys.thread(root.id),
    origin: { conversationId: channel.id, threadId: root.id },
  };
  const destination = { conversationId: channel.id, threadId: root.id };
  expect(
    await x.call(
      "subscribe",
      {
        requestId: crypto.randomUUID(),
        scope: "record",
        recordId: task.entityId,
        events: ["progress"],
        instructions: "Report completion.",
        stopOnCompletion: true,
        destination,
      },
      spec,
    ),
  ).toMatchObject({ created: true, stopOnCompletion: true, destination });
});

test("standing-watch status and destination changes need current owner input", async () => {
  const x = await fixture();
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Fix",
  });
  const watch = await x.call(
    "subscribe",
    {
      requestId: crypto.randomUUID(),
      scope: "record",
      recordId: task.entityId,
      events: ["progress"],
      instructions: "Report progress.",
    },
    x.spec,
  );
  await x.work.updateSubscription(watch.subscriptionId, { standing: true });
  const channel = await x.alice.createConversation({ kind: "channel", name: "Reports" });
  const root = await x.alice.sendMessage(channel.id, "Reports here.");
  const destination = { conversationId: channel.id, threadId: root.id };
  const change = () =>
    x.call(
      "update_subscription",
      {
        requestId: crypto.randomUUID(),
        subscriptionId: watch.subscriptionId,
        taskStatus: "completed",
        destination,
        instructions: "Report completed work here.",
      },
      x.spec,
    );
  expect(await rejection(change())).toBeInstanceOf(ValidationError);
  await x.addInput(
    await x.alice.sendMessage(x.dm.id, "Change the watch to completed work and report in Reports."),
  );
  expect(await change()).toMatchObject({ taskStatus: "completed", destination, standing: true });
});
