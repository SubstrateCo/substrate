import { ValidationError } from "../../../errors";
import { agentSubscriptions, messagingMessages } from "../../../schema";
import {
  conversationSubscriptionFixture,
  subscriptionFixture,
} from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { finishTurn } from "../host/lifecycle/finish";
import { updateSubscription } from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("completion retirement requires an individual task and progress events", async () => {
  const x = await subscriptionFixture(f);
  const watch = {
    scope: "record",
    stopOnCompletion: true,
    instructions: "Tell me when done.",
  } as const;
  expect(
    await rejection(x.subscribe({ ...watch, recordId: x.project.entityId }, "agent")),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      x.subscribe({ ...watch, recordId: x.task.entityId, groups: ["comments"] }, "agent"),
    ),
  ).toBeInstanceOf(ValidationError);
});

for (const placement of ["reply", "other thread", "first report"] as const) {
  test(`completion reports must match the saved thread: ${placement}`, async () => {
    const x = await conversationSubscriptionFixture(f);
    const root =
      placement === "first report" ? null : await x.post({ userId: "alice" }, "Report here.");
    const target =
      placement === "other thread" ? await x.post({ userId: "alice" }, "Other discussion.") : root;
    const watch = await x.subscribe(
      {
        scope: "record",
        recordId: x.task.entityId,
        instructions: "Report completion.",
        stopOnCompletion: true,
        destination: { conversationId: x.channel.id, threadId: root?.id ?? null },
      },
      "agent",
    );
    await x.alice.tasks.update(x.task.entityId, { status: "completed" });
    const now = new Date(Date.now() + 600_000);
    const [batch] = await x.claim({}, now);
    const turn = await x.turnRow(batch!.turn.id);
    const messageId = crypto.randomUUID();
    await f.db.insert(messagingMessages).values({
      id: messageId,
      conversationId: x.channel.id,
      threadId: target?.id ?? null,
      authorActorEntityId: x.agent.actorId,
      authorOrganizationId: f.orgA,
      body: "Ship is done.",
      originTurnId: turn.id,
    });
    // Publishing saves the first top-level report as the new thread root.
    if (!root)
      await f.db
        .update(agentSubscriptions)
        .set({ destinationThreadId: messageId })
        .where(eq(agentSubscriptions.id, watch.id));
    await x.run((db) => finishTurn(db, turn, { status: "completed" }, null, now));
    if (placement === "other thread")
      expect(await x.reload(watch)).toMatchObject({ status: "active" });
    else expect(await x.reload(watch)).toBeUndefined();
  });
}

for (const mode of ["reported", "silent", "reopened", "revised", "ongoing"] as const) {
  test(`finishing an individual task watch: ${mode}`, async () => {
    const x = await subscriptionFixture(f);
    const watch = await x.subscribe(
      {
        scope: "record",
        recordId: x.task.entityId,
        instructions: "Report completion.",
        stopOnCompletion: mode !== "ongoing",
      },
      "agent",
    );
    await x.alice.tasks.update(x.task.entityId, { status: "completed" });
    const now = new Date(Date.now() + 600_000);
    const [batch] = await x.claim({}, now);
    const turn = await x.turnRow(batch!.turn.id);
    if (mode !== "silent")
      await f.db.insert(messagingMessages).values({
        conversationId: x.dm.id,
        authorActorEntityId: x.agent.actorId,
        authorOrganizationId: f.orgA,
        body: "Ship is done.",
        originTurnId: turn.id,
      });
    if (mode === "reopened") await x.alice.tasks.update(x.task.entityId, { status: "in_progress" });
    if (mode === "revised")
      await x.run((db) =>
        updateSubscription(db, watch, { instructions: "Keep watching." }, "owner"),
      );
    await x.run((db) => finishTurn(db, turn, { status: "completed" }, null, now));
    if (mode === "reported") expect(await x.reload(watch)).toBeUndefined();
    else expect(await x.reload(watch)).toMatchObject({ status: "active" });
  });
}
