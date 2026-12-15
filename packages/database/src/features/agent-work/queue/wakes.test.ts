import { ValidationError } from "../../../errors";
import {
  agentSessions,
  agentSubscriptions,
  agentTurns,
  desktopDevices,
  userAgents,
} from "../../../schema";
import { hostFixture } from "../../../testing/agent-work/host";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { finishTurn, type FinishTurnInput } from "../host/lifecycle/finish";
import { startTurn } from "../host/lifecycle/lifecycle";
import { fireDueReviews } from "../subscriptions/review/review";
import { updateSubscription } from "../subscriptions/subscriptions";
import { stopTurns } from "../turns/stop";
import { setWake } from "./wakes";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function running(task = false) {
  const x = await hostFixture(f);
  const alice = f.forActor(f.alice);
  if (task) {
    const project = await alice.projects.create({ name: "Delivery" });
    await alice.tasks.create({
      title: "Ship",
      projectEntityId: project.entityId,
      assigneeActorEntityId: x.agent.actorId,
    });
  } else await x.alice.sendMessage(x.dm.id, "Check progress");
  const start = async (at?: Date) => {
    const [claim] = await x.claim({}, at);
    const id = claim!.turn.id;
    await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
    return x.turnRow(id);
  };
  const first = await start();
  const session = (
    await f.db.select().from(agentSessions).where(eq(agentSessions.id, first.sessionId))
  )[0]!;
  const wake = (id: string, minutes: number) =>
    x.run((tx) =>
      setWake(tx, session, id, {
        requestId: crypto.randomUUID(),
        note: "Check again",
        at: new Date(Date.now() + minutes * 60_000),
      }),
    );
  const finish = (turn: typeof first, input: FinishTurnInput = { status: "completed" }) =>
    x.run((tx) => finishTurn(tx, turn, input, x.identity.deviceId, new Date()));
  return { ...x, first, start, finish, wake, session, tasks: alice.tasks };
}

test("a stale host finish cannot replace a stop with recovery or leave a timer", async () => {
  const x = await running();
  const wake = await x.wake(x.first.id, 5);
  const handoff = await x.item(x.session, { source: "epoch", fromEpoch: 1 });
  await x.run((tx) => stopTurns(tx, eq(agentTurns.id, x.first.id), "stop"));
  await x.finish(x.first, { status: "interrupted", interruption: "app", resume: "Retry" });
  expect((await x.turnRow(x.first.id)).interruption).toBe("stop");
  expect((await x.itemRow(wake.id)).status).toBe("dropped");
  expect((await x.itemRow(handoff.id)).status).toBe("dropped");
  expect((await x.items()).some((item) => item.source === "recovery")).toBe(false);
});

test("cancellation invalidates timers even without an earlier stop", async () => {
  const x = await running();
  const wake = await x.wake(x.first.id, 5);
  await x.finish(x.first, { status: "cancelled" });
  expect((await x.itemRow(wake.id)).status).toBe("dropped");
  expect(await rejection(x.wake(x.first.id, 10))).toBeInstanceOf(ValidationError);
});

test("a recovery cannot restart backoff or multiply a timer check", async () => {
  const x = await running();
  const wake = await x.wake(x.first.id, 5);
  await x.finish(x.first);
  const check = await x.start(new Date(wake.availableAt.getTime() + 1000));
  await x.finish(check, { status: "interrupted", interruption: "app", resume: "Resume" });
  const recovery = await x.start();
  expect((await rejection(x.wake(recovery.id, 5))).message).toContain("twice as far apart");
  await x.wake(recovery.id, 15);
  expect((await rejection(x.wake(recovery.id, 30))).message).toContain("one more wake");
});

test("the last silent timer leaves a visible wait instead of starting another check", async () => {
  const x = await running();
  let turn = x.first;
  for (const minutes of [5, 15]) {
    const wake = await x.wake(turn.id, minutes);
    await x.finish(turn);
    turn = await x.start(new Date(wake.availableAt.getTime() + 1000));
  }
  await x.finish(turn, { status: "completed", outcome: "silent", resume: "Check again" });
  expect(await x.turnRow(turn.id)).toMatchObject({
    status: "needs_attention",
    error: expect.stringContaining("follow-up"),
  });
  expect((await x.items()).some((item) => item.source === "recovery")).toBe(false);
});

test("a reported reply cannot complete an open assignment; task completion clears its wait", async () => {
  const x = await running(true);
  await x.finish(x.first, { status: "completed", outcome: "replied" });
  expect((await x.turnRow(x.first.id)).status).toBe("needs_attention");
  await x.tasks.update(x.session.key.slice("task:".length), { status: "completed" });
  expect((await x.turnRow(x.first.id)).status).toBe("completed");
});

test("a responsible subscription pause holds its task timer through recovery", async () => {
  const x = await running(true);
  const id = x.session.key.slice("task:".length);
  const discussion = await x.tasks.ensureDiscussion(id);
  await x.alice.sendMessage(discussion, "The deadline moved.");
  await x.finish(x.first);
  const comment = await x.start(new Date(Date.now() + 3_600_000));
  await x.finish(comment, { status: "interrupted", interruption: "app", resume: "Resume" });
  const recovered = await x.start();
  const wake = await x.wake(recovered.id, 5);
  await x.finish(recovered);
  const due = new Date(wake.availableAt.getTime() + 1000);
  const [watch] = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.userAgentId, x.agent.agentId));
  const paused = await x.run((tx) => updateSubscription(tx, watch!, { paused: true }, "owner"));
  expect(await x.claim({}, due)).toEqual([]);
  await x.run((tx) => updateSubscription(tx, paused, { paused: false }, "owner"));
  expect((await x.claim({}, due))[0]?.items[0]?.id).toBe(wake.id);
});

test("a later instruction revision cannot revive a task timer from an earlier comment", async () => {
  const x = await running(true);
  const discussion = await x.tasks.ensureDiscussion(x.session.key.slice("task:".length));
  await x.alice.sendMessage(discussion, "Verify the shipment");
  await x.finish(x.first);
  const comment = await x.start(new Date(Date.now() + 3_600_000));
  const timer = await x.wake(comment.id, 5);
  await x.finish(comment);
  const [watch] = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.userAgentId, x.agent.agentId));
  const changed = await x.run((tx) =>
    updateSubscription(tx, watch!, { instructions: "Check the invoice instead." }, "owner"),
  );
  // A later turn can update the rolling session's revision. The old timer
  // must still use the revision on the input that caused it.
  await f.db
    .update(agentSessions)
    .set({ sourceRevision: changed.revision })
    .where(eq(agentSessions.id, x.session.id));
  expect(await x.claim({}, new Date(timer.availableAt.getTime() + 1000))).toEqual([]);
});

test("weekly recovery runs with proactive assistance off but waits for device resume", async () => {
  const x = await subscriptionFixture(f);
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch the release.",
  });
  await f.db
    .update(agentSubscriptions)
    .set({ lastEventAt: new Date() })
    .where(eq(agentSubscriptions.id, watch.id));
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  await x.run((tx) => fireDueReviews(tx));
  const [weekly] = await x.claim();
  const id = weekly!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
  const turn = await x.turnRow(id);
  await x.run((tx) =>
    finishTurn(
      tx,
      turn,
      { status: "interrupted", interruption: "app", resume: "Resume review" },
      x.identity.deviceId,
      new Date(),
    ),
  );
  const pause = (backgroundPaused: boolean) =>
    f.db
      .update(desktopDevices)
      .set({ backgroundPaused })
      .where(eq(desktopDevices.id, x.identity.deviceId));
  await pause(true);
  expect(await x.claim()).toEqual([]);
  await pause(false);
  const [recovery] = await x.claim();
  expect(recovery?.items[0]?.source).toBe("recovery");
});
