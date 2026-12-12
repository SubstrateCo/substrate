import { sessionKeys } from "@substrate/contracts/agent-work";

import { commit } from "../../../core/effects";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { agentSessions, desktopDevices, userAgents, messagingMessages } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { refillMs } from "../admission/device-budget";
import { finishHeldTurn, startTurn } from "../host/lifecycle/lifecycle";
import { setWake } from "../queue/wakes";
import {
  approveRoutine,
  createRoutine,
  requireRoutine,
  updateRoutine,
  type NewRoutine,
} from "./routines";
import { fireDueRoutines } from "./scheduler";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

const daily: NewRoutine = {
  name: "Digest",
  prompt: "Summarize the day.",
  cron: "0 9 * * *",
  timezone: "Europe/Berlin",
  enabled: true,
  destination: null,
};

async function routines() {
  const x = await hostFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const agentCreate = (input: Partial<NewRoutine> = {}) =>
    x.run((tx) => createRoutine(tx, x.owner, x.agent.agentId, { ...daily, ...input }, "agent"));
  const row = (id: string) => requireRoutine(f.db, x.owner, id);
  return { ...x, owner: x.owner, repository: owner, agentCreate, row };
}

test("the owner's routine is approved as saved and posts to the owner's DM with the agent", async () => {
  const x = await routines();
  const { result } = await x.repository.createRoutine(x.agent.agentId, daily);
  expect(result).toMatchObject({
    revision: 1,
    approvedRevision: 1,
    destination: { conversationId: x.dm.id, threadId: null },
    enabled: true,
  });
  expect(Date.parse(result.nextFireAt!)).toBeGreaterThan(Date.now());
  expect(await x.repository.listRoutines(x.agent.agentId)).toEqual([result]);
});

for (const permission of ["approved", "ask", "revoked"]) {
  test(`scheduled reports with proactive assistance off: ${permission}`, async () => {
    const allowReport = permission === "approved";
    const x = await routines();
    await f.db
      .update(userAgents)
      .set({ proactiveEnabled: false })
      .where(eq(userAgents.id, x.agent.agentId));
    const { result } = await x.repository.createRoutine(x.agent.agentId, { ...daily, allowReport });
    const due = new Date(Date.parse(result.nextFireAt!) + 1000);
    await x.run((tx) => fireDueRoutines(tx, due));
    const [claim] = await x.claim({}, due);
    const turnId = claim!.turn.id;
    await x.run((tx) => startTurn(tx, x.identity, turnId, { attempt: 1, droppedItemIds: [] }, due));
    const send = (requestId: string, topLevel = false) =>
      executeAgentTool(
        f.db,
        { ...x.agentIdentity, installationId: x.agent.identity.installationId },
        "reply",
        { requestId, body: "Daily digest", topLevel },
        { turnId, attempt: 1 },
      );
    expect(await rejection(send(crypto.randomUUID(), true))).toBeInstanceOf(ValidationError);
    const id = crypto.randomUUID();
    const first = await send(id);
    expect((await send(id)).result).toEqual(first.result);
    if (allowReport) {
      expect(await rejection(send(crypto.randomUUID()))).toBeInstanceOf(ValidationError);
    }
    const posts = await f.db
      .select()
      .from(messagingMessages)
      .where(eq(messagingMessages.originTurnId, turnId));
    expect(posts.map((row) => row.conversationId)).toEqual(allowReport ? [x.dm.id] : []);
    if (!allowReport) {
      if (!("pending" in first.result)) throw new Error("Missing send proposal");
      if (permission === "revoked") {
        await x.repository.updateRoutine(result.id, { prompt: "Check only the queue." });
        expect(await rejection(send(crypto.randomUUID()))).toBeInstanceOf(AccessDeniedError);
      }
      const approval = await x.repository.approveProposal(first.result.pending.requestId);
      expect(approval.result.outcome.status).toBe(permission === "revoked" ? "failed" : "executed");
      const sent = await f.db
        .select()
        .from(messagingMessages)
        .where(eq(messagingMessages.originTurnId, turnId));
      expect(sent.map((row) => [row.body, row.conversationId])).toEqual(
        permission === "revoked" ? [] : [["Daily digest", x.dm.id]],
      );
    }
  });
}

for (const sent of [true, false])
  test(`a delayed timer cannot publish after a newer run (previous report sent: ${sent})`, async () => {
    const x = await routines();
    const { result } = await x.repository.createRoutine(x.agent.agentId, {
      ...daily,
      allowReport: true,
    });
    const start = async (now: Date) => {
      const [claim] = await x.claim({}, now);
      const id = claim!.turn.id;
      await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }, now));
      return id;
    };
    const finish = (id: string, now: Date) =>
      x.run((tx) =>
        finishHeldTurn(
          tx,
          x.identity,
          id,
          {
            attempt: 1,
            status: "completed",
            outcome: "silent",
            error: null,
            interruption: null,
            attentionReason: null,
            consumedItemIds: [],
            stillQueuedItemIds: [],
            usage: null,
          },
          now,
        ),
      );
    const send = (turnId: string) =>
      executeAgentTool(
        f.db,
        { ...x.agentIdentity, installationId: x.agent.identity.installationId },
        "reply",
        { requestId: crypto.randomUUID(), body: "Daily digest" },
        { turnId, attempt: 1 },
      );
    const first = new Date(result.nextFireAt!);
    await x.run((tx) => fireDueRoutines(tx, first));
    const original = await start(first);
    if (sent) await send(original);
    const next = (await x.row(result.id)).nextFireAt!;
    const at = new Date(+next + 120_000);
    const session = await x.session({ kind: "routine", key: sessionKeys.routine(result.id) });
    await x.run((tx) =>
      setWake(
        tx,
        session,
        original,
        { requestId: crypto.randomUUID(), at, note: "Check progress" },
        first,
      ),
    );
    await finish(original, first);
    await x.run((tx) => fireDueRoutines(tx, next));
    const subsequent = await start(next);
    await finish(subsequent, next);
    const wake = await start(at);
    expect(await rejection(send(wake))).toBeInstanceOf(ValidationError);
    expect((await x.turnRow(subsequent)).reportSent).toBe(false);
  });

test("a routine the agent creates or revises waits for the owner; pausing keeps the approval", async () => {
  const x = await routines();
  const created = await x.agentCreate();
  expect(created.approvedRevision).toBeNull();
  await x.repository.approveRoutine(created.id, 1);
  const paused = await x.run(async (tx) =>
    updateRoutine(tx, await x.row(created.id), { enabled: false }, "agent"),
  );
  expect(paused).toMatchObject({ revision: 1, approvedRevision: 1, enabled: false });
  const revised = await x.run(async (tx) =>
    updateRoutine(tx, await x.row(created.id), { prompt: "Summarize the week." }, "agent"),
  );
  expect(revised).toMatchObject({ revision: 2, approvedRevision: 1 });
  const { result } = await x.repository.updateRoutine(created.id, { cron: "0 10 * * *" });
  expect(result).toMatchObject({ revision: 3, approvedRevision: 3 });
});

test("pausing an unapproved routine neither approves it nor lets the agent restart it", async () => {
  const x = await routines();
  const created = await x.agentCreate();
  const { result } = await x.repository.updateRoutine(created.id, { enabled: false });
  expect(result.approvedRevision).toBeNull();
  const paused = await x.row(created.id);
  expect(
    await rejection(x.run((tx) => updateRoutine(tx, paused, { enabled: true }, "agent"))),
  ).toBeInstanceOf(ValidationError);
  const resumed = await x.repository.updateRoutine(created.id, { enabled: true });
  expect(resumed.result.approvedRevision).toBeNull();
});

test("approval names a revision; a routine that changed since is a conflict", async () => {
  const x = await routines();
  const created = await x.agentCreate();
  await x.run(async (tx) =>
    updateRoutine(tx, await x.row(created.id), { name: "Weekly" }, "agent"),
  );
  expect(await rejection(x.repository.approveRoutine(created.id, 1))).toBeInstanceOf(ConflictError);
  const { result } = await x.repository.approveRoutine(created.id, 2);
  expect(result).toMatchObject({ revision: 2, approvedRevision: 2 });
});

test("a routine checks its schedule and destination, and is its owner's only", async () => {
  const x = await routines();
  expect(await rejection(x.agentCreate({ cron: "61 * * * *" }))).toBeInstanceOf(ValidationError);
  const hidden = await x.bob.createConversation({
    kind: "channel",
    name: "bob-only",
    private: true,
  });
  expect(
    await rejection(x.agentCreate({ destination: { conversationId: hidden.id, threadId: null } })),
  ).toBeInstanceOf(AccessDeniedError);
  const created = await x.agentCreate();
  const bob = await ownerAgentWork(f.db, { userId: "bob", organizationId: f.orgA });
  expect(await rejection(bob.approveRoutine(created.id, 1))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(bob.deleteRoutine(created.id))).toBeInstanceOf(AccessDeniedError);
});

test("a new destination invalidates the old run, and deletion drops the next queued run", async () => {
  const x = await routines();
  const { result: routine } = await x.repository.createRoutine(x.agent.agentId, daily);
  await x.run((tx) => fireDueRoutines(tx, new Date(Date.parse(routine.nextFireAt!) + 1000)));
  const channel = await x.alice.createConversation({ kind: "channel", name: "general" });
  const { result: updated } = await x.repository.updateRoutine(routine.id, {
    destination: { conversationId: channel.id, threadId: null },
  });
  const [session] = await f.db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.key, sessionKeys.routine(routine.id)));
  expect(session).toMatchObject({
    destinationConversationId: channel.id,
    destinationThreadId: null,
  });
  expect((await x.items()).map((item) => item.reason)).toEqual(["routine_changed"]);
  await x.run((tx) => fireDueRoutines(tx, new Date(Date.parse(updated.nextFireAt!) + 1000)));
  await x.repository.deleteRoutine(routine.id);
  expect((await x.items()).map((item) => [item.source, item.status, item.reason])).toEqual([
    ["routine", "dropped", "routine_changed"],
    ["routine", "dropped", "routine_deleted"],
  ]);
  expect(await x.repository.listRoutines(x.agent.agentId)).toEqual([]);
});

test("approving runs from the next occurrence after now", async () => {
  const x = await routines();
  const created = await x.agentCreate({ cron: "* * * * *" });
  const later = new Date(Date.now() + 10 * 60_000);
  const approved = await x.run(async (tx) => approveRoutine(tx, await x.row(created.id), 1, later));
  expect(approved.nextFireAt!.getTime()).toBeGreaterThan(later.getTime());
});

test("an expired routine never catches up, including at its exact cutoff", async () => {
  const x = await routines();
  const now = new Date("2026-12-01T08:00:00Z");
  const expiresAt = "2026-12-01T09:00:00Z";
  const created = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        ...daily,
        timezone: "UTC",
        expiresAt,
      },
      "owner",
      now,
    ),
  );
  expect(created.nextFireAt).toBeNull();
  expect(await x.run((tx) => fireDueRoutines(tx, new Date(expiresAt)))).toBe(0);
  expect(await x.run((tx) => fireDueRoutines(tx, new Date("2026-12-03T10:00:00Z")))).toBe(0);
});

test("pausing a routine holds its due occurrence until the owner resumes it", async () => {
  const x = await routines();
  const { result } = await x.repository.createRoutine(x.agent.agentId, daily);
  const due = new Date(Date.parse(result.nextFireAt!) + 1000);
  await x.run((tx) => fireDueRoutines(tx, due));
  await x.repository.updateRoutine(result.id, { enabled: false });
  expect(await x.claim({}, due)).toEqual([]);
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);
  await x.repository.updateRoutine(result.id, { enabled: true });
  expect(await x.claim({}, due)).toHaveLength(1);
});

test("a pause committed between start eligibility and reservation preserves the due run", async () => {
  const x = await routines();
  const { result } = await x.repository.createRoutine(x.agent.agentId, daily);
  const due = new Date(result.nextFireAt!);
  await x.run((tx) => fireDueRoutines(tx, due));
  const [claim] = await x.claim({}, due);
  const reserving = Promise.withResolvers<void>();
  const { db } = recordQueries((query) => {
    if (query.startsWith('update "desktop_devices"')) reserving.resolve();
  });
  const start = () =>
    commit(db, (tx) =>
      startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }, due),
    );
  let pending: ReturnType<typeof start> | undefined;
  await x.run(async (tx) => {
    await updateRoutine(
      tx,
      await requireRoutine(tx, x.owner, result.id),
      { enabled: false },
      "owner",
      due,
    );
    pending = start();
    await Promise.race([reserving.promise, pending]);
  });
  await pending;
  expect((await x.itemRow(claim!.items[0]!.id)).status).toBe("pending");
  expect((await x.row(result.id)).runsStarted).toBe(0);
  await x.repository.updateRoutine(result.id, { enabled: true });
  expect((await x.claim({}, due)).flatMap((turn) => turn.items.map((item) => item.id))).toEqual([
    claim!.items[0]!.id,
  ]);
});

test("a pause based on a pre-start read cannot reschedule an exhausted routine", async () => {
  const x = await routines();
  const { result } = await x.repository.createRoutine(x.agent.agentId, { ...daily, maxRuns: 1 });
  const due = new Date(result.nextFireAt!);
  await x.run((tx) => fireDueRoutines(tx, due));
  const [claim] = await x.claim({}, due);
  const before = await x.row(result.id);
  await x.run((tx) =>
    startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }, due),
  );
  await x.run((tx) => updateRoutine(tx, before, { enabled: false }, "owner", due));
  expect(await x.row(result.id)).toMatchObject({
    runsStarted: 1,
    nextFireAt: null,
    enabled: false,
  });
});

test("a queued routine cannot start at its deadline", async () => {
  const x = await routines();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 120_000).toISOString();
  await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        ...daily,
        cron: "* * * * *",
        expiresAt,
      },
      "owner",
      now,
    ),
  );
  await x.run((tx) => fireDueRoutines(tx, new Date(now.getTime() + 60_000)));
  expect((await x.items()).filter((item) => item.source === "routine")).toHaveLength(1);
  expect(await x.claim({}, new Date(expiresAt))).toEqual([]);
  expect((await x.items()).map((item) => [item.status, item.reason])).toEqual([
    ["dropped", "routine_ended"],
  ]);
});

test("run limits count starts, not scheduling or claims, and survive edits and pauses", async () => {
  const x = await routines();
  const now = new Date();
  const created = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        ...daily,
        cron: "* * * * *",
        maxRuns: 1,
      },
      "owner",
      now,
    ),
  );
  const due = new Date(now.getTime() + 60_000);
  await x.run((tx) => fireDueRoutines(tx, due));
  expect((await x.row(created.id)).runsStarted).toBe(0);
  const claimed = await x.claim({}, due);
  expect(claimed).toHaveLength(1);
  expect((await x.row(created.id)).runsStarted).toBe(0);
  await x.run((tx) =>
    startTurn(tx, x.identity, claimed[0]!.turn.id, { attempt: 1, droppedItemIds: [] }, due),
  );
  await x.run((tx) =>
    startTurn(tx, x.identity, claimed[0]!.turn.id, { attempt: 1, droppedItemIds: [] }, due),
  );
  expect(await x.claim({}, due)).toEqual([]);
  expect(await x.row(created.id)).toMatchObject({ runsStarted: 1, nextFireAt: null });
  await x.repository.updateRoutine(created.id, { enabled: false });
  await x.repository.updateRoutine(created.id, { enabled: true, name: "Renamed" });
  expect(await x.row(created.id)).toMatchObject({ runsStarted: 1, nextFireAt: null });
  expect(await x.run((tx) => fireDueRoutines(tx, new Date(due.getTime() + 60_000)))).toBe(0);
});

test("changing a routine's limits requires a new approval", async () => {
  const x = await routines();
  const created = await x.agentCreate();
  await x.repository.approveRoutine(created.id, 1);
  const updated = await x.run(async (tx) =>
    updateRoutine(
      tx,
      await x.row(created.id),
      {
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        maxRuns: 5,
      },
      "agent",
    ),
  );
  expect(updated).toMatchObject({ revision: 2, approvedRevision: 1, maxRuns: 5 });
});

test("routine limits reject past deadlines and invalid run counts", async () => {
  const x = await routines();
  for (const changes of [
    { expiresAt: "not a timestamp" },
    { expiresAt: "2020-01-01T00:00:00Z" },
    { maxRuns: 0 },
    { maxRuns: 1.5 },
    { maxRuns: -1 },
  ]) {
    expect(await rejection(x.agentCreate(changes))).toBeInstanceOf(ValidationError);
  }
});

test("a routine claimed before its deadline cannot start after it", async () => {
  const x = await routines();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 120_000);
  const routine = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        ...daily,
        cron: "* * * * *",
        expiresAt: expiresAt.toISOString(),
      },
      "owner",
      now,
    ),
  );
  const due = new Date(now.getTime() + 60_000);
  await x.run((tx) => fireDueRoutines(tx, due));
  const [claimed] = await x.claim({}, due);
  expect(
    await x.run((tx) =>
      startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }, expiresAt),
    ),
  ).toEqual({ status: "cancelled" });
  expect((await x.row(routine.id)).runsStarted).toBe(0);
  expect((await x.items()).map((item) => item.reason)).toEqual(["routine_ended"]);
});

test("a newer tick supersedes an unstarted claim without spending a run or device allowance", async () => {
  const x = await routines();
  const { result } = await x.repository.createRoutine(x.agent.agentId, {
    ...daily,
    cron: "* * * * *",
    maxRuns: 1,
    allowReport: true,
  });
  const first = new Date(result.nextFireAt!);
  const second = new Date(+first + 60_000);
  await x.run((tx) => fireDueRoutines(tx, first));
  const [old] = await x.claim({}, first);
  await x.run((tx) => fireDueRoutines(tx, second));
  const start = (id: string) =>
    x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }, second));
  expect((await start(old!.turn.id)).status).toBe("cancelled");
  expect((await x.row(result.id)).runsStarted).toBe(0);
  const [current] = await x.claim({}, second);
  expect(current!.items.map((item) => item.sourceRef)).toMatchObject([
    { source: "routine", scheduledAt: second.toISOString() },
  ]);
  expect((await start(current!.turn.id)).status).toBe("running");
  const [device] = await f.db
    .select()
    .from(desktopDevices)
    .where(eq(desktopDevices.id, x.identity.deviceId));
  expect(device!.automaticFullAt).toEqual(new Date(+second + refillMs));
});

test("resume drops an older claim returned to the queue after a newer tick arrived", async () => {
  const x = await routines();
  const { result } = await x.repository.createRoutine(x.agent.agentId, {
    ...daily,
    cron: "* * * * *",
  });
  const first = new Date(result.nextFireAt!);
  const second = new Date(+first + 60_000);
  await x.run((tx) => fireDueRoutines(tx, first));
  const [old] = await x.claim({}, first);
  const pause = (backgroundPaused: boolean) =>
    f.db
      .update(desktopDevices)
      .set({ backgroundPaused })
      .where(eq(desktopDevices.id, x.identity.deviceId));
  await pause(true);
  await x.run((tx) => fireDueRoutines(tx, second));
  await x.run((tx) =>
    startTurn(tx, x.identity, old!.turn.id, { attempt: 1, droppedItemIds: [] }, second),
  );
  expect(await x.claim({}, second)).toEqual([]);
  await pause(false);
  const [current] = await x.claim({}, second);
  expect(current!.items.map((item) => item.sourceRef)).toMatchObject([
    { source: "routine", scheduledAt: second.toISOString() },
  ]);
  expect((await x.itemRow(old!.items[0]!.id)).status).toBe("superseded");
});

test("concurrent start requests count the routine run once", async () => {
  const x = await routines();
  const now = new Date();
  const routine = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        ...daily,
        cron: "* * * * *",
        maxRuns: 5,
      },
      "owner",
      now,
    ),
  );
  const due = new Date(now.getTime() + 60_000);
  await x.run((tx) => fireDueRoutines(tx, due));
  const [claimed] = await x.claim({}, due);
  const start = () =>
    x.run((tx) =>
      startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }, due),
    );
  expect(await Promise.all([start(), start()])).toEqual([
    { status: "running" },
    { status: "running" },
  ]);
  expect((await x.row(routine.id)).runsStarted).toBe(1);
  expect((await x.turnRow(claimed!.turn.id)).goalStarts).toBe(1);
  const [device] = await f.db
    .select({ fullAt: desktopDevices.automaticFullAt })
    .from(desktopDevices)
    .where(eq(desktopDevices.id, x.identity.deviceId));
  expect(device!.fullAt).toEqual(new Date(due.getTime() + refillMs));
});

test("a five-run routine stops after five starts, including a failed run", async () => {
  const x = await routines();
  const now = new Date();
  const routine = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        ...daily,
        cron: "* * * * *",
        maxRuns: 5,
      },
      "owner",
      now,
    ),
  );
  for (let count = 1; count <= 5; count++) {
    const due = new Date(now.getTime() + count * 60_000);
    expect(await x.run((tx) => fireDueRoutines(tx, due))).toBe(1);
    const [claimed] = await x.claim({}, due);
    expect(claimed).toBeDefined();
    await x.run((tx) =>
      startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }, due),
    );
    await x.run((tx) =>
      finishHeldTurn(
        tx,
        x.identity,
        claimed!.turn.id,
        {
          attempt: 1,
          status: count === 1 ? "failed" : "completed",
          outcome: "silent",
          error: null,
          attentionReason: null,
          interruption: null,
          consumedItemIds: [],
          stillQueuedItemIds: [],
          usage: null,
        },
        due,
      ),
    );
    expect((await x.row(routine.id)).runsStarted).toBe(count);
  }
  expect((await x.row(routine.id)).nextFireAt).toBeNull();
  const later = new Date(now.getTime() + 6 * 60_000);
  expect(await x.run((tx) => fireDueRoutines(tx, later))).toBe(0);
  expect(await x.claim({}, later)).toEqual([]);
});
