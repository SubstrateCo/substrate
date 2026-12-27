import { sessionKeys } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { ActorRepositories, createRepositories } from "../../../repositories";
import {
  agentRequests,
  agentTurns,
  agentWorkItems,
  desktopDevices,
  entityGrants,
  member,
  messagingMessages,
  userAgents,
} from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { hostFixture } from "../../../testing/agent-work/host";
import {
  conversationSubscriptionFixture,
  subscriptionFixture,
} from "../../../testing/agent-work/subscriptions";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { insertTurn, routineTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { ownerBatchWindowMs } from "../queue/batching";
import { fireDueRoutines } from "../routines/scheduler";
import { recordTurnSources } from "../turns/turn-sources";
import { queueBlocker } from "./activity-context";
import { activityPageSize } from "./views";
import { expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";

const f = setupDatabase();

test("activity explains the same device holds that prevent delivery", async () => {
  const x = await views();
  const agentId = x.agent.agentId;
  const { agents } = await createRepositories(f.db).forOwnerSession(x.agent.identity);
  const { result } = await x.owner.createRoutine(agentId, {
    name: "Launch",
    prompt: "Check readiness.",
    cron: "0 9 * * *",
    timezone: "UTC",
    enabled: true,
    destination: null,
  });
  const due = new Date(Date.parse(result.nextFireAt!) + 1000);
  await x.run((tx) => fireDueRoutines(tx, due));
  const reason = async () => (await x.owner.agentActivity(x.agent.agentId)).queue[0]?.waitReason;
  await agents.saveTriggers({ agentId, proactiveEnabled: false });
  await agents.saveTriggers({ agentId, deviceId: x.identity.deviceId, backgroundPaused: true });
  expect(await reason()).toBe("background_paused");
  expect(await x.claim({}, due)).toEqual([]);
});

test("activity exposes the full pending batch before a desktop claims it and explains offline work", async () => {
  const x = await views();
  const first = await x.alice.sendMessage(x.dm.id, "Summarize customer feedback");
  const second = await x.alice.sendMessage(x.dm.id, "Include the renewal risks", first.id);
  await f.db
    .update(desktopDevices)
    .set({ lastSeenAt: new Date(0) })
    .where(eq(desktopDevices.id, x.agent.device.id));
  const activity = await x.owner.agentActivity(x.agent.agentId);
  expect(activity.turns).toEqual([]);
  expect(activity.currentTurns).toEqual([]);
  expect(activity.queue).toEqual([
    expect.objectContaining({
      subject: "Summarize customer feedback",
      waitReason: "desktop_offline",
      blockingTurnId: null,
      items: [
        expect.objectContaining({ sourceRef: expect.objectContaining({ messageId: first.id }) }),
        expect.objectContaining({ sourceRef: expect.objectContaining({ messageId: second.id }) }),
      ],
    }),
  ]);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.agent.agentId));
  expect((await x.owner.agentActivity(x.agent.agentId)).queue[0]?.waitReason).toBe("agent_off");
  await f.db
    .update(userAgents)
    .set({ enabled: true, homeDeviceId: null })
    .where(eq(userAgents.id, x.agent.agentId));
  expect((await x.owner.agentActivity(x.agent.agentId)).queue[0]?.waitReason).toBe("no_desktop");
});

test("activity says when scheduled work stops waiting, and nothing for other waits", async () => {
  const x = await views();
  await x.alice.sendMessage(x.dm.id, "Now");
  const now = await x.owner.agentActivity(x.agent.agentId);
  expect(now.queue[0]?.waitReason).toBe("pickup");
  expect(now.refreshInMs).toBeNull();
  const later = new Date(Date.now() + 10 * 60_000);
  await f.db.update(agentWorkItems).set({ availableAt: later, deadlineAt: later });
  const scheduled = await x.owner.agentActivity(x.agent.agentId);
  expect(scheduled.queue[0]?.waitReason).toBe("scheduled");
  expect(scheduled.refreshInMs).toBeGreaterThan(9 * 60_000);
  expect(scheduled.refreshInMs).toBeLessThanOrEqual(10 * 60_000);
});

test("the message batching window stays pickup work, while a later deadline is scheduled", async () => {
  const x = await views();
  const root = await x.alice.sendMessage(x.dm.id, "Now");
  const session = await x.session({ key: sessionKeys.dm(root.id), kind: "dm" });
  const [item] = await x.items();
  const device = (await x.owner.listStatus())[0]!.device;
  const now = new Date();
  const waitReason = (delay: number) =>
    queueBlocker({
      enabled: true,
      device,
      session,
      items: [{ ...item!, availableAt: new Date(now.getTime() + delay) }],
      live: undefined,
      attention: undefined,
      agentSlots: [0],
      agentLimit: 3,
      now,
    }).waitReason;
  expect(waitReason(ownerBatchWindowMs)).toBe("pickup");
  expect(waitReason(ownerBatchWindowMs + 1)).toBe("scheduled");
});

test("other agents count toward desktop activity but do not block pickup", async () => {
  const x = await views();
  await x.alice.sendMessage(x.dm.id, "Review the launch risks");
  await f.db
    .update(agentWorkItems)
    .set({ availableAt: new Date(0) })
    .where(eq(agentWorkItems.userAgentId, x.agent.agentId));
  for (let index = 0; index < 3; index++) {
    const sibling = await x.sibling(`Private work ${index}`);
    await insertTurn(f.db, sibling, {
      key: sessionKeys.dm(x.dm.id),
      kind: "interactive",
      origin: null,
    });
  }
  const full = await x.owner.agentActivity(x.agent.agentId);
  expect(full.deviceCounts).toEqual({ deviceId: x.identity.deviceId, running: 3, waiting: 1 });
  expect(full.queue[0]).toMatchObject({ waitReason: "pickup", blockingTurnId: null });
  expect(full.currentTurns).toEqual([]);
});

test("device counts follow the home across workspaces and exclude work after membership loss", async () => {
  const x = await views();
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  const other = await ownedAgent(f, "alice", "Private helper", f.orgB);
  const messaging = f.messaging("alice", f.orgB);
  const dm = await messaging.createConversation({ kind: "agent_dm", agentIds: [other.agentId] });
  await messaging.sendMessage(dm.id, "Private work");
  const activity = () => x.owner.agentActivity(x.agent.agentId);
  expect((await activity()).deviceCounts?.waiting).toBe(0);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: x.identity.deviceId })
    .where(eq(userAgents.id, other.agentId));
  const shared = await activity();
  expect(shared.deviceCounts?.waiting).toBe(1);
  expect(shared.queue).toEqual([]);
  expect(shared.subjects).toEqual({});
  await f.db.delete(member).where(eq(member.id, "alice-b"));
  expect((await activity()).deviceCounts?.waiting).toBe(0);
});

test("current work remains visible when newer history fills a page and queue links to its blocker", async () => {
  const x = await views();
  const root = await x.alice.sendMessage(x.dm.id, "Review the launch plan");
  const [claimed] = await x.claim();
  await f.db
    .update(agentTurns)
    .set({ status: "needs_attention", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, claimed!.turn.id));
  await x.alice.sendMessage(x.dm.id, "Then send the update", root.id);
  for (let index = 0; index <= activityPageSize; index++) {
    const turn = await insertTurn(f.db, x.agent, {
      key: sessionKeys.dm(x.dm.id),
      kind: "interactive",
      origin: null,
    });
    await f.db.update(agentTurns).set({ status: "completed" }).where(eq(agentTurns.id, turn.id));
  }
  const activity = await x.owner.agentActivity(x.agent.agentId);
  expect(activity.turns).toHaveLength(activityPageSize);
  expect(activity.currentTurns.map((turn) => turn.id)).toEqual([claimed!.turn.id]);
  expect(activity.queue[0]).toMatchObject({
    waitReason: "needs_attention",
    blockingTurnId: claimed!.turn.id,
  });
  expect(activity.subjects[claimed!.turn.id]).toBe("Review the launch plan");
});

test("conversation work keeps its source visible when the host consumes it during the read", async () => {
  const x = await views();
  const message = await x.alice.sendMessage(x.dm.id, "Start working");
  const host = await hostWork(f.db, x.agent.identity);
  const db = drizzle(f.db.$client);
  const owner = await ownerAgentWork(db, { userId: "alice", organizationId: f.orgA });
  const select = db.select.bind(db);
  let reads = Promise.resolve();
  let advanced = false;
  const intercept = (fields?: Parameters<typeof select>[0]) => {
    const builder = fields ? select(fields) : select();
    const from = builder.from.bind(builder);
    // SAFETY: The wrapper forwards the original table and preserves the builder's result type.
    builder.from = ((table: Parameters<typeof from>[0]) => {
      const query = from(table);
      if (table === agentTurns || table === agentWorkItems) {
        const execute = query.execute.bind(query);
        query.execute = async (...input: Parameters<typeof execute>) => {
          if (advanced) return execute(...input);
          const result = reads.then(async () => {
            const rows = await execute(...input);
            if (advanced) return rows;
            advanced = true;
            const [claimed] = await x.claim();
            await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
            await host.progress(claimed!.turn.id, {
              attempt: 1,
              consumedItemIds: claimed!.items.map((item) => item.id),
            });
            return rows;
          });
          reads = result.then(() => {});
          return result;
        };
      }
      return query;
    }) as typeof builder.from;
    return builder;
  };
  // SAFETY: The interceptor forwards both select overloads without changing their selection.
  const read = spyOn(db, "select").mockImplementation(intercept as typeof db.select);
  try {
    const work = await owner.conversationWork(x.dm.id);
    expect(advanced).toBe(true);
    expect(
      work.items.some(
        (item) =>
          item.sourceRef?.source === "owner_message" && item.sourceRef.messageId === message.id,
      ) ||
        work.turns.some((turn) =>
          turn.sourceMessages.some((source) => source.messageId === message.id),
        ),
    ).toBe(true);
  } finally {
    read.mockRestore();
  }
});

test("conversation history cannot displace current work or stopped work needing attention", async () => {
  const x = await views();
  const live = await insertTurn(f.db, x.agent, {
    key: sessionKeys.dm(x.dm.id),
    kind: "interactive",
    origin: { conversationId: x.dm.id, threadId: null },
  });
  await f.db
    .update(agentTurns)
    .set({ status: "needs_attention", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, live.id));
  const running = await insertTurn(
    f.db,
    x.agent,
    routineTurn({ conversationId: x.dm.id, threadId: null }),
  );
  for (let index = 0; index < 51; index++) {
    const history = await insertTurn(f.db, x.agent, {
      key: sessionKeys.dm(x.dm.id),
      kind: "interactive",
      origin: { conversationId: x.dm.id, threadId: null },
    });
    await f.db.update(agentTurns).set({ status: "completed" }).where(eq(agentTurns.id, history.id));
  }
  const work = await x.owner.conversationWork(x.dm.id);
  expect(work.turns.find((turn) => turn.id === live.id)?.status).toBe("needs_attention");
  expect(work.turns.find((turn) => turn.id === running.id)?.status).toBe("running");
  expect(work.turns.filter((turn) => turn.status === "completed")).toHaveLength(50);
});

async function views() {
  const x = await hostFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const bobWork = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  return { ...x, owner, bobWork };
}

test("a turn's outputs are the replies and requests it made; the conversation shows its work", async () => {
  const x = await views();
  const root = await x.alice.sendMessage(x.dm.id, "Ask me something");
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const reply = await executeAgentTool(
    f.db,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Which one?",
      ask: { question: "Which one?", options: [{ label: "A" }, { label: "B" }] },
    },
    { turnId: claimed!.turn.id, attempt: 1 },
  );
  if ("pending" in reply.result) throw new Error("The reply waits for approval.");
  const output = reply.result.output;
  const turn = await x.owner.turn(claimed!.turn.id);
  expect(turn.outputs.map(({ kind, id }) => ({ kind, id }))).toEqual([
    { kind: "message", id: output.messageId },
    { kind: "request", id: output.questionId! },
  ]);
  expect(turn).toMatchObject({ status: "running", placeVisible: true, sessionKind: "dm" });
  expect(turn.wakeReasons).toEqual(["Owner sent a direct message"]);
  await x.alice.sendMessage(x.dm.id, "And then", root.id);
  const work = await x.owner.conversationWork(x.dm.id);
  expect(work.sessions.map((session) => [session.key, session.placeVisible])).toEqual([
    [sessionKeys.dm(root.id), true],
  ]);
  expect(work.turns.map((row) => row.id)).toEqual([claimed!.turn.id]);
  expect(work.items.map((item) => [item.source, item.status])).toEqual([
    ["owner_message", "submitted"],
    ["owner_message", "pending"],
  ]);
  expect(await rejection(x.bobWork.conversationWork(x.dm.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(x.bobWork.turn(claimed!.turn.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(x.bobWork.agentActivity(x.agent.agentId))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("a turn's outputs list every record it created, of any type, and not the ones it changed", async () => {
  const x = await views();
  await x.alice.sendMessage(x.dm.id, "Plan the launch");
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const repos = new ActorRepositories(f.db, {
    organizationId: f.orgA,
    actorEntityId: x.agent.actorId,
    turnId: claimed!.turn.id,
  });
  const project = await repos.projects.create({ name: "Launch" });
  const task = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Draft the announcement",
  });
  const other = await f
    .forActor(f.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Other" });
  await repos.tasks.update(other.entityId, { priority: "high" });

  const turn = await x.owner.turn(claimed!.turn.id);
  expect(turn.outputs).toEqual([
    { kind: "record", entityType: "project", id: project.entityId, createdAt: expect.any(String) },
    { kind: "record", entityType: "task", id: task.entityId, createdAt: expect.any(String) },
  ]);
});

test("a turn shows the source messages its host reported first, and the requests its items answer", async () => {
  const x = await views();
  const first = await x.alice.sendMessage(x.dm.id, "Ask me which week");
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const other = await x.alice.sendMessage(x.dm.id, "Another message");
  const source = (message: typeof first, conversationId = x.dm.id) => ({
    messageId: message.id,
    conversationId,
    threadId: null,
    createdAt: message.createdAt.toISOString(),
  });
  await host.progress(claimed!.turn.id, {
    attempt: 1,
    consumedItemIds: [],
    sourceMessages: [source(first), source(other, crypto.randomUUID())],
  });
  await host.progress(claimed!.turn.id, {
    attempt: 1,
    consumedItemIds: [],
    sourceMessages: [source(other)],
  });
  expect((await x.owner.turn(claimed!.turn.id)).sourceMessages).toEqual([source(first)]);
  // The unrelated message is its own goal, not part of the later answer.
  const unrelated = (await x.items()).find(
    ({ sourceRef }) => sourceRef.source === "owner_message" && sourceRef.messageId === other.id,
  );
  await x.owner.discardItem(unrelated!.id);

  const reply = await executeAgentTool(
    f.db,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "reply",
    { requestId: crypto.randomUUID(), body: "Which week?", ask: { question: "Which week?" } },
    { turnId: claimed!.turn.id, attempt: 1 },
  );
  if ("pending" in reply.result) throw new Error("The reply waits for approval.");
  const questionId = reply.result.output.questionId!;
  await f.db
    .update(agentTurns)
    .set({ status: "completed", leaseDeviceId: null, leaseExpiresAt: null })
    .where(eq(agentTurns.id, claimed!.turn.id));
  await x.owner.respondToRequest(questionId, { type: "questions", answers: { answer: ["Next"] } });
  const [answered] = await x.claim();
  const [request] = await f.db
    .select({ anchorMessageId: agentRequests.anchorMessageId })
    .from(agentRequests)
    .where(eq(agentRequests.id, questionId));
  expect((await x.owner.turn(answered!.turn.id)).requestAnchors).toEqual([
    { requestId: questionId, anchorMessageId: request!.anchorMessageId },
  ]);
  expect((await x.owner.turn(claimed!.turn.id)).requestAnchors).toEqual([]);
});

test("activity pages through the agent's turns, newest first; the first page has its sessions", async () => {
  const x = await views();
  const spec = { key: sessionKeys.dm(x.dm.id), kind: "interactive" as const, origin: null };
  const ids: string[] = [];
  for (let index = 0; index <= activityPageSize; index++) {
    const turn = await insertTurn(f.db, x.agent, spec);
    await f.db
      .update(agentTurns)
      .set({
        status: "completed",
        createdAt: new Date(Date.now() - (activityPageSize - index) * 1000),
      })
      .where(eq(agentTurns.id, turn.id));
    ids.push(turn.id);
  }
  const first = await x.owner.agentActivity(x.agent.agentId);
  expect(first.turns.map((turn) => turn.id)).toEqual(ids.slice(1).reverse());
  expect(first.sessions.map((session) => session.key)).toEqual([sessionKeys.dm(x.dm.id)]);
  const second = await x.owner.agentActivity(x.agent.agentId, first.nextCursor!);
  expect(second).toEqual({
    sessions: [expect.anything()],
    currentTurns: [],
    queue: [],
    subjects: {},
    turns: [expect.anything()],
    nextCursor: null,
    refreshInMs: null,
  });
  expect(second.turns[0]!.id).toBe(ids[0]!);
  for (const cursor of [
    "nope",
    `0:${"-".repeat(36)}`,
    `8640000000000001:${ids[0]}`,
    `-8640000000000001:${ids[0]}`,
  ])
    expect(await rejection(x.owner.agentActivity(x.agent.agentId, cursor))).toBeInstanceOf(
      ValidationError,
    );
});

test("routine history filters dates before pagination without hiding older current work", async () => {
  const x = await views();
  const now = Date.now();
  const since = new Date(now - 86_400_000).toISOString();
  const routineIds = [];
  for (const age of [2 * 86_400_000, 43_200_000, 21_600_000]) {
    const turn = await insertTurn(f.db, x.agent, routineTurn(null));
    await f.db
      .update(agentTurns)
      .set({
        status: "completed",
        createdAt: new Date(now - age),
        finishedAt: new Date(now - age),
      })
      .where(eq(agentTurns.id, turn.id));
    if (age < 86_400_000) routineIds.unshift(turn.id);
  }
  for (let index = 0; index <= activityPageSize; index++) {
    const turn = await insertTurn(f.db, x.agent, {
      key: sessionKeys.dm(x.dm.id),
      kind: "interactive",
      origin: null,
    });
    await f.db.update(agentTurns).set({ status: "completed" }).where(eq(agentTurns.id, turn.id));
  }
  const current = await insertTurn(f.db, x.agent, routineTurn(null));
  await f.db
    .update(agentTurns)
    .set({ createdAt: new Date(now - 2 * 86_400_000) })
    .where(eq(agentTurns.id, current.id));
  const filtered = await x.owner.agentActivity(x.agent.agentId, undefined, {
    since,
    sessionKind: "routine",
  });
  expect(filtered.turns.map((turn) => turn.id)).toEqual(routineIds);
  expect(filtered.currentTurns.map((turn) => turn.id)).toEqual([current.id]);
  expect(filtered.nextCursor).toBeNull();
});

test("access to the result DM does not reveal a watch after the owner loses the watched record", async () => {
  const x = await subscriptionFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch progress.",
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Launch plan" });
  const activity = () => owner.agentActivity(x.agent.agentId);
  const before = await activity();
  expect(before.queue[0]?.subject).toBe("Launch plan");
  expect(before.queue[0]?.wakeReasons).toEqual(["Observation watch: Title changed"]);
  expect(before.sessions[0]?.key).toBe(sessionKeys.subscription(watch.id));
  await f.db.delete(entityGrants).where(eq(entityGrants.entityId, x.project.entityId));
  const after = await activity();
  expect(after.queue).toEqual([]);
  expect(after.subjects).toEqual({});
  expect(after.deviceCounts?.waiting).toBe(0);
  expect(after.sessions[0]?.key).toBeNull();
});

test("activity orders matched messages by posting time even when delivered out of order", async () => {
  const x = await conversationSubscriptionFixture(f);
  const root = await x.post({ userId: "bob" }, "Report");
  await x.subscribeTo(x.channel.id, { threadId: root.id });
  const latest = await x.post({ userId: "bob" }, "Login fails", root.id);
  const earlier = await x.post({ userId: "bob" }, "Details", root.id);
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date(Date.now() + 1000) })
    .where(eq(messagingMessages.id, latest.id));
  const owner = await ownerAgentWork(f.db, x.owner);
  const [claim] = await x.claim({}, new Date(Date.now() + 600_000));
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claim!.turn.id, { attempt: 1, droppedItemIds: [] });
  const activity = await owner.agentActivity(x.agent.agentId);
  expect(activity.currentTurns[0]?.matchedMessages?.map((message) => message.messageId)).toEqual([
    earlier.id,
    latest.id,
  ]);
  expect(activity.subjects[latest.id]).toBe("Login fails");
});

test("running watch details explain the activation only while its source is readable", async () => {
  const x = await subscriptionFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const { result: watch } = await owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "record",
    recordId: x.task.entityId,
    events: ["content"],
    instructions: "Watch progress.",
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Launch plan" });
  const [claim] = await x.claim({}, new Date(Date.now() + 600_000));
  const id = claim!.turn.id;
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(id, { attempt: 1, droppedItemIds: [] });
  const visible = await owner.turn(id);
  expect(visible).toMatchObject({
    deviceName: x.agent.device.name,
    subscriptionIds: [watch.id],
    wakeReasons: ["Observation watch: Title changed"],
    itemIds: claim!.items.map((item) => item.id),
    placeVisible: true,
  });
  await f.db.delete(entityGrants).where(eq(entityGrants.entityId, x.project.entityId));
  const activity = await owner.agentActivity(x.agent.agentId);
  for (const turn of [await owner.turn(id), activity.currentTurns[0]]) {
    expect(turn).toMatchObject({
      id,
      subscriptionIds: [],
      wakeReasons: [],
      itemIds: [],
      placeVisible: false,
    });
    expect(turn?.deviceName).toBeUndefined();
    expect(turn?.sessionKey).toBeUndefined();
  }
  expect(activity.subjects).toEqual({});
});

test("work in a place the owner cannot open keeps its state but hides its place and text", async () => {
  const x = await views();
  const hidden = await x.bob.createConversation({
    kind: "channel",
    name: "bob-only",
    private: true,
  });
  const root = await x.bob.sendMessage(hidden.id, "Secret plan");
  const place = { conversationId: hidden.id, threadId: root.id };
  const turn = await insertTurn(f.db, x.agent, {
    key: sessionKeys.thread(root.id),
    kind: "interactive",
    origin: place,
  });
  await f.db
    .update(agentTurns)
    .set({
      activity: "Reading the secret plan",
      error: "Quoted: secret plan",
      quotaFailure: { poolId: "secret allowance", meterId: "weekly" },
    })
    .where(eq(agentTurns.id, turn.id));
  await recordTurnSources(f.db, { id: turn.id, organizationId: f.orgA }, [
    { conversationId: hidden.id, messageId: root.id },
  ]);
  const activity = await x.owner.agentActivity(x.agent.agentId);
  expect(activity.sessions).toEqual([
    expect.objectContaining({ key: null, origin: null, placeVisible: false, kind: "thread" }),
  ]);
  expect(activity.currentTurns).toEqual([
    expect.objectContaining({
      id: turn.id,
      status: "running",
      activity: null,
      error: null,
      quotaFailure: null,
      sourceMessages: [],
      wakeReasons: [],
      placeVisible: false,
    }),
  ]);
  expect(activity.subjects).toEqual({});
  const session = await x.session({
    key: sessionKeys.thread(root.id),
    kind: "thread",
    origin: place,
  });
  await x.item(session, { source: "owner_message", messageId: root.id, ...place });
  const queued = await x.owner.agentActivity(x.agent.agentId);
  expect(queued.queue).toEqual([]);
  expect(queued.deviceCounts).toEqual({ deviceId: x.identity.deviceId, running: 0, waiting: 0 });
  expect(queued.subjects).toEqual({});
});
