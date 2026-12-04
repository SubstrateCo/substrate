import { sessionKeys } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { agentSessions } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { finishHeldTurn, startTurn } from "../host/lifecycle/lifecycle";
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

test("a new destination moves the routine's session, and deleting drops its queued run", async () => {
  const x = await routines();
  const { result: routine } = await x.repository.createRoutine(x.agent.agentId, daily);
  await x.run((tx) => fireDueRoutines(tx, new Date(Date.parse(routine.nextFireAt!) + 1000)));
  const channel = await x.alice.createConversation({ kind: "channel", name: "general" });
  await x.repository.updateRoutine(routine.id, {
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
  await x.repository.deleteRoutine(routine.id);
  expect((await x.items()).map((item) => [item.source, item.status, item.reason])).toEqual([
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
  await Promise.all([start(), start()]);
  expect((await x.row(routine.id)).runsStarted).toBe(1);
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
