import { sessionKeys, type AgentWorkCaller } from "@substrate/contracts/agent-work";

import { measureDatabaseWork } from "../../../measurement";
import { agentRoutines, agentSessions, userAgents } from "../../../schema";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { recoverHeldTurn, startTurn } from "../host/lifecycle/lifecycle";
import { createRoutine, updateRoutine, type NewRoutine } from "./routines";
import { fireDueRoutines, fireRoutines, nextRoutineFireAt } from "./scheduler";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

const at = (value: string) => new Date(value);

async function scheduled(input: Partial<NewRoutine> = {}, author: AgentWorkCaller = "owner") {
  const x = await hostFixture(f);
  const routine = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        name: "Digest",
        prompt: "Summarize the day.",
        cron: "0 16 * * *",
        timezone: "America/New_York",
        enabled: true,
        destination: null,
        ...input,
      },
      author,
      at("2026-03-07T12:00:00Z"),
    ),
  );
  const fire = (now: Date) => x.run((tx) => fireDueRoutines(tx, now));
  const row = async () =>
    (await f.db.select().from(agentRoutines).where(eq(agentRoutines.id, routine.id)))[0]!;
  return { ...x, routine, fire, row };
}

test("a due routine queues one item in its own session and moves to its next local time", async () => {
  const x = await scheduled();
  expect(x.routine.nextFireAt?.toISOString()).toBe("2026-03-07T21:00:00.000Z");
  expect(await x.fire(at("2026-03-07T20:59:00Z"))).toBe(0);
  expect(await x.fire(at("2026-03-07T21:00:05Z"))).toBe(1);
  const [item] = await x.items();
  expect(item).toMatchObject({
    source: "routine",
    body: "Summarize the day.",
    sourceRef: {
      source: "routine",
      routineId: x.routine.id,
      revision: 1,
      scheduledAt: "2026-03-07T21:00:00.000Z",
    },
  });
  const [session] = await f.db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.id, item!.sessionId));
  expect(session).toMatchObject({
    key: sessionKeys.routine(x.routine.id, x.routine.revision),
    destinationConversationId: x.dm.id,
  });
  expect(await x.row()).toMatchObject({
    lastFiredAt: at("2026-03-07T21:00:00Z"),
    nextFireAt: at("2026-03-08T20:00:00Z"),
  });
});

test("an idle scheduler tick is one read, and a due tick still fires", async () => {
  const x = await scheduled();
  const idle = await measureDatabaseWork(() => fireRoutines(f.db, at("2026-03-07T20:59:00Z")));
  expect(idle.result.result).toBe(0);
  expect(idle.statements).toBe(1);
  const due = await measureDatabaseWork(() => fireRoutines(f.db, at("2026-03-07T21:00:05Z")));
  expect(due.result.result).toBe(1);
  expect(await x.items()).toHaveLength(1);
});

test("a full batch reads billing once per workspace and commits each occurrence once", async () => {
  const x = await scheduled();
  const { id, ...template } = await x.row();
  await f.db
    .insert(agentRoutines)
    .values(Array.from({ length: 99 }, () => ({ ...template, id: crypto.randomUUID() })));
  const now = at("2026-03-07T21:00:05Z");
  const { db, queries } = recordQueries();
  const fired = await fireRoutines(db, now);
  expect(fired.result).toBe(100);
  expect(fired.hints).toHaveLength(1);
  const ids = new Set(
    (await x.items()).map(
      ({ sourceRef }) => sourceRef.source === "routine" && sourceRef.routineId,
    ),
  );
  expect(ids.size).toBe(100);
  expect(ids.has(id)).toBe(true);
  expect(await x.fire(now)).toBe(0);
  expect(queries.filter((query) => selectsFrom(query, "organization"))).toHaveLength(1);
  expect(queries.length).toBeLessThanOrEqual(306);
});

test("missed ticks collapse into the latest without replacing an admitted prompt", async () => {
  const x = await scheduled();
  await x.fire(at("2026-03-07T21:00:05Z"));
  expect(await x.fire(at("2026-03-09T22:00:00Z"))).toBe(1);
  expect(
    (await x.items()).map((item) => [
      item.status,
      item.sourceRef.source === "routine" && item.sourceRef.scheduledAt,
    ]),
  ).toEqual([
    ["pending", "2026-03-07T21:00:00.000Z"],
    ["pending", "2026-03-09T20:00:00.000Z"],
  ]);
  expect((await x.row()).nextFireAt).toEqual(at("2026-03-10T20:00:00Z"));
});

test("unapproved, paused, and disabled agents' routines do not fire", async () => {
  const unapproved = await scheduled({}, "agent");
  await f.db
    .update(agentRoutines)
    .set({ approvedRevision: null })
    .where(eq(agentRoutines.id, unapproved.routine.id));
  expect(await unapproved.fire(at("2026-03-07T21:00:05Z"))).toBe(0);
  await f.db
    .update(agentRoutines)
    .set({ approvedRevision: 1, enabled: false })
    .where(eq(agentRoutines.id, unapproved.routine.id));
  expect(await unapproved.fire(at("2026-03-07T21:00:05Z"))).toBe(0);
  await f.db
    .update(agentRoutines)
    .set({ enabled: true })
    .where(eq(agentRoutines.id, unapproved.routine.id));
  await f.db
    .update(userAgents)
    .set({ enabled: false })
    .where(eq(userAgents.id, unapproved.agent.agentId));
  expect(await unapproved.fire(at("2026-03-07T21:00:05Z"))).toBe(0);
  expect(await unapproved.items()).toEqual([]);
});

test("run limits count outstanding inbox prompts across instruction revisions", async () => {
  const x = await scheduled({ maxRuns: 2 });
  expect(await x.fire(at("2026-03-07T21:00:05Z"))).toBe(1);
  await x.run(async (tx) =>
    updateRoutine(
      tx,
      await x.row(),
      { prompt: "A new instruction." },
      "owner",
      at("2026-03-08T12:00:00Z"),
    ),
  );
  expect(await x.fire(at("2026-03-08T20:00:05Z"))).toBe(1);
  await x.run(async (tx) =>
    updateRoutine(
      tx,
      await x.row(),
      { prompt: "Another instruction." },
      "owner",
      at("2026-03-09T12:00:00Z"),
    ),
  );
  expect(await x.fire(at("2026-03-09T20:00:05Z"))).toBe(0);
  expect((await x.items()).map((item) => [item.body, item.status])).toEqual([
    ["Summarize the day.", "pending"],
    ["A new instruction.", "pending"],
  ]);
  expect((await x.row()).runsStarted).toBe(0);
  expect(await nextRoutineFireAt(f.db, at("2026-03-09T20:00:05Z"))).toBeNull();
});

test("a retry does not reserve the routine allowance a second time", async () => {
  const x = await scheduled({ maxRuns: 2 });
  const first = at("2026-03-07T21:00:05Z");
  await x.fire(first);
  const [claim] = await x.claim({}, first);
  await x.run((tx) =>
    startTurn(tx, x.identity, claim!.turn.id, { attempt: 1, droppedItemIds: [] }, first),
  );
  await x.run((tx) =>
    recoverHeldTurn(tx, x.identity, claim!.turn.id, { attempt: 1, unfinishedTool: false }, first),
  );
  expect((await x.row()).runsStarted).toBe(1);
  expect(await x.fire(at("2026-03-08T20:00:05Z"))).toBe(1);
  expect(await x.fire(at("2026-03-09T20:00:05Z"))).toBe(0);
});
