import { agentAsk, askRequestPayload, sessionKeys } from "@substrate/contracts/agent-work";

import { measureDatabaseWork } from "../../../measurement";
import { agentRequests, agentSessions, agentTurns, agentWorkItems } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { insertTurn, routineTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { statusViews } from "./status";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

interface ExplainPlan {
  "Relation Name"?: string;
  "Actual Rows": number;
  "Actual Loops": number;
  "Rows Removed by Filter"?: number;
  Plans?: ExplainPlan[];
}

test("status reads have a bounded statement budget, including empty and visible places", async () => {
  const owner = { userId: "alice", organizationId: f.orgA };
  const empty = await measureDatabaseWork(() => statusViews(f.db, owner));
  expect(empty.result).toEqual([]);
  expect(empty.statements).toBe(1);

  const { agent, dm } = await agentWorkFixture(f);
  const withoutPlace = await measureDatabaseWork(() => statusViews(f.db, owner));
  expect(withoutPlace.result[0]).toMatchObject({ state: "idle", queuedCount: 0 });
  expect(withoutPlace.statements).toBeLessThanOrEqual(2);
  await insertTurn(f.db, agent, routineTurn({ conversationId: dm.id, threadId: null }));
  const withPlace = await measureDatabaseWork(() => statusViews(f.db, owner));
  expect(withPlace.result[0]).toMatchObject({ state: "working", liveConversationId: dm.id });
  expect(withPlace.statements).toBeLessThanOrEqual(3);
});

test("status reads only the live turn and session columns it shows", async () => {
  const owner = { userId: "alice", organizationId: f.orgA };
  const { agent, dm } = await agentWorkFixture(f);
  const turn = await insertTurn(
    f.db,
    agent,
    routineTurn({ conversationId: dm.id, threadId: null }),
  );
  await f.db.update(agentTurns).set({ activity: "Writing" }).where(eq(agentTurns.id, turn.id));
  const recorded = recordQueries();
  const [view] = await statusViews(recorded.db, owner);
  expect(view).toMatchObject({ state: "working", liveConversationId: dm.id, activity: "Writing" });
  const live = recorded.queries.find((query) => query.includes('"updated_sessions"'))!;
  for (const column of ['"usage"', '"error"', '"outcome"', '"folder_key"', '"reset_reason"'])
    expect(live).not.toContain(column);
});

test("status counts requests independently for several owned agents", async () => {
  const owner = { userId: "alice", organizationId: f.orgA };
  const payload = askRequestPayload(agentAsk.parse({ question: "Continue?" }));
  const ids: string[] = [];
  for (let i = 0; i < 8; i++) {
    const agent = await ownedAgent(f, "alice", `Agent ${i}`);
    ids.push(agent.agentId);
    const spec = routineTurn(null);
    const turn = await insertTurn(f.db, agent, spec);
    await f.db.update(agentTurns).set({ status: "completed" }).where(eq(agentTurns.id, turn.id));
    await f.db.insert(agentRequests).values(
      Array.from({ length: 100 }, () => ({
        organizationId: f.orgA,
        userAgentId: agent.agentId,
        agentActorEntityId: agent.actorId,
        ownerUserId: "alice",
        sessionKey: spec.key,
        turnId: turn.id,
        kind: "question" as const,
        mode: "async" as const,
        payload,
      })),
    );
  }
  for (const table of [agentRequests, agentSessions, agentTurns]) {
    await f.db.execute(sql`analyze ${table}`);
  }
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() => statusViews(recorded.db, owner));
  expect(measured.statements).toBe(2);
  expect(measured.result).toEqual(
    ids.map((userAgentId, i) =>
      expect.objectContaining({
        userAgentId,
        agent: expect.objectContaining({ name: `Agent ${i}` }),
        state: "needs_you",
        queuedCount: 0,
      }),
    ),
  );
  // SAFETY: These parameters are the ones logged for this successfully executed query.
  const explained = await f.db.$client.unsafe<{ "QUERY PLAN": { Plan: ExplainPlan }[] }[]>(
    `explain (analyze, buffers, format json) ${recorded.queries[0]!}`,
    recorded.parameters[0] as never[],
  );
  const nodes = [explained[0]!["QUERY PLAN"][0]!.Plan];
  let requestRowsVisited = 0;
  for (const node of nodes) {
    if (node["Relation Name"] === "agent_requests") {
      requestRowsVisited +=
        (node["Actual Rows"] + (node["Rows Removed by Filter"] ?? 0)) * node["Actual Loops"];
    }
    nodes.push(...(node.Plans ?? []));
  }
  expect(requestRowsVisited).toBe(800);
  if (process.env.STATUS_QUERY_PLANS) {
    for (const [index, query] of recorded.queries.entries()) {
      // SAFETY: The logger captured the same driver parameters used by the successful query.
      const plan = await f.db.$client.unsafe(
        `explain (analyze, buffers) ${query}`,
        recorded.parameters[index] as never[],
      );
      for (const line of plan)
        console.log(
          JSON.stringify({ scenario: "owned-request-backlog", index, plan: line["QUERY PLAN"] }),
        );
    }
    console.log(
      JSON.stringify({
        scenario: "owned-request-backlog",
        statements: measured.statements,
        durationMs: measured.durationMs,
      }),
    );
  }
  await f.db
    .update(agentRequests)
    .set({ status: "resolved" })
    .where(eq(agentRequests.userAgentId, ids[0]!));
  expect(
    (await statusViews(f.db, owner)).map((row) => ({ id: row.userAgentId, state: row.state })),
  ).toEqual(ids.map((id, i) => ({ id, state: i === 0 ? "idle" : "needs_you" })));
});

test("status aggregates stay independent and scoped with unrelated work", async () => {
  const { agent, owner } = await agentWorkFixture(f);
  const other = await ownedAgent(f, "bob", "Other");
  const idle = await ownedAgent(f, "alice", "Idle");
  const target = await insertTurn(f.db, agent, routineTurn(null));
  const attention = await insertTurn(f.db, agent, routineTurn(null));
  await f.db
    .update(agentTurns)
    .set({ status: "needs_attention" })
    .where(eq(agentTurns.id, attention.id));
  const ref = {
    organizationId: f.orgA,
    userAgentId: other.agentId,
    agentActorEntityId: other.actorId,
    ownerUserId: "bob",
  };
  const sessions = await f.db
    .insert(agentSessions)
    .values(
      Array.from({ length: 2000 }, (_, i) => ({
        ...ref,
        key: sessionKeys.routine(`unrelated-${i}`),
        kind: "routine" as const,
      })),
    )
    .returning({ id: agentSessions.id });
  const unrelatedTurns = await f.db
    .insert(agentTurns)
    .values(
      sessions.map((session, i): typeof agentTurns.$inferInsert => ({
        ...ref,
        sessionId: session.id,
        folderKey: `main:unrelated-${i}`,
        kind: "unattended",
        status: "needs_attention",
      })),
    )
    .returning({ id: agentTurns.id });
  const targetRef = {
    ...ref,
    userAgentId: agent.agentId,
    agentActorEntityId: agent.actorId,
    ownerUserId: "alice",
  };
  const now = new Date();
  const payload = askRequestPayload(agentAsk.parse({ question: "Continue?" }));
  await f.db.insert(agentWorkItems).values([
    ...sessions.map((session, i) => ({
      ...ref,
      sessionId: session.id,
      source: "owner_message" as const,
      sourceRef: {
        source: "owner_message" as const,
        messageId: crypto.randomUUID(),
        conversationId: crypto.randomUUID(),
        threadId: null,
      },
      lane: "owner" as const,
      dedupeKey: `unrelated-${i}`,
      availableAt: now,
      deadlineAt: now,
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      ...targetRef,
      sessionId: target.sessionId,
      source: "owner_message" as const,
      sourceRef: {
        source: "owner_message" as const,
        messageId: crypto.randomUUID(),
        conversationId: crypto.randomUUID(),
        threadId: null,
      },
      lane: "owner" as const,
      dedupeKey: `target-${i}`,
      availableAt: now,
      deadlineAt: now,
      status: i < 3 ? ("pending" as const) : ("consumed" as const),
    })),
    {
      ...targetRef,
      sessionId: target.sessionId,
      source: "thread_context",
      sourceRef: {
        source: "thread_context",
        messageIds: [crypto.randomUUID()],
        targetTurnId: target.id,
        conversationId: crypto.randomUUID(),
        threadId: crypto.randomUUID(),
      },
      lane: "owner",
      dedupeKey: "passive",
      availableAt: now,
      deadlineAt: now,
    },
  ]);
  await f.db.insert(agentRequests).values([
    ...sessions.map((_, i) => ({
      ...ref,
      sessionKey: sessionKeys.routine(`unrelated-${i}`),
      turnId: unrelatedTurns[i]!.id,
      kind: "question" as const,
      mode: "async" as const,
      payload,
    })),
    {
      ...targetRef,
      sessionKey: sessionKeys.routine("target"),
      turnId: target.id,
      kind: "question",
      mode: "async",
      payload,
      expiresAt: new Date(0),
    },
  ]);
  const updatedAt = new Date("2026-01-01T00:00:00Z");
  await f.db.update(agentSessions).set({ updatedAt }).where(eq(agentSessions.id, target.sessionId));
  await f.db
    .update(agentSessions)
    .set({ updatedAt: new Date("2025-01-01T00:00:00Z") })
    .where(eq(agentSessions.id, attention.sessionId));
  for (const table of [agentSessions, agentTurns, agentRequests, agentWorkItems]) {
    await f.db.execute(sql`analyze ${table}`);
  }
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() => statusViews(recorded.db, owner));
  expect(measured.statements).toBeLessThanOrEqual(2);
  expect(measured.result).toHaveLength(2);
  expect(measured.result.find((row) => row.userAgentId === agent.agentId)).toMatchObject({
    state: "needs_you",
    queuedCount: 3,
    updatedAt: updatedAt.toISOString(),
  });
  expect(measured.result.find((row) => row.userAgentId === idle.agentId)).toMatchObject({
    state: "idle",
    queuedCount: 0,
  });
  if (process.env.STATUS_QUERY_PLANS) {
    for (const [index, query] of recorded.queries.entries()) {
      // SAFETY: The logger captured the same driver parameters used by the successful query.
      const plan = await f.db.$client.unsafe(
        `explain (analyze, buffers) ${query}`,
        recorded.parameters[index] as never[],
      );
      for (const line of plan) console.log(JSON.stringify({ index, plan: line["QUERY PLAN"] }));
    }
    console.log(
      JSON.stringify({ statements: measured.statements, durationMs: measured.durationMs }),
    );
  }
  await f.db.update(agentTurns).set({ status: "completed" }).where(eq(agentTurns.id, attention.id));
  expect(
    (await statusViews(f.db, owner)).find((row) => row.userAgentId === agent.agentId)?.state,
  ).toBe("working");
  await f.db.update(agentTurns).set({ status: "completed" }).where(eq(agentTurns.id, target.id));
  expect(
    (await statusViews(f.db, owner)).find((row) => row.userAgentId === agent.agentId),
  ).toMatchObject({
    state: "queued",
    queuedCount: 3,
  });
  await f.db.insert(agentRequests).values({
    ...targetRef,
    sessionKey: "routine:open",
    turnId: target.id,
    kind: "question",
    mode: "async",
    payload,
  });
  expect(
    (await statusViews(f.db, owner)).find((row) => row.userAgentId === agent.agentId)?.state,
  ).toBe("needs_you");
  expect(await statusViews(f.db, { ...owner, organizationId: f.orgB })).toEqual([]);
});

async function sharedThread() {
  const fixture = await agentWorkFixture(f);
  const shared = await fixture.bob.createConversation({
    kind: "channel",
    name: "secret-plans",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await fixture.bob.sendMessage(shared.id, "Secret root");
  return { ...fixture, shared, root };
}

test("status and needs-you say when they change by time alone, without another statement", async () => {
  const { agent, owner } = await agentWorkFixture(f);
  const work = await ownerAgentWork(f.db, owner);
  expect((await work.listStatus())[0]!.refreshInMs).toBeNull();
  expect((await work.listNeedsYou()).refreshInMs).toBeNull();
  const turn = await insertTurn(f.db, agent, routineTurn(null));
  const ref = {
    organizationId: f.orgA,
    userAgentId: agent.agentId,
    agentActorEntityId: agent.actorId,
    ownerUserId: "alice",
  };
  const wakeAt = new Date(Date.now() + 10 * 60_000);
  await f.db.insert(agentWorkItems).values({
    ...ref,
    sessionId: turn.sessionId,
    source: "self_wake",
    sourceRef: { source: "self_wake", setInTurnId: turn.id },
    lane: "background",
    dedupeKey: "wake",
    availableAt: wakeAt,
    deadlineAt: wakeAt,
  });
  const due = (await work.listStatus())[0]!;
  expect(due).toMatchObject({ state: "working", queuedCount: 0 });
  expect(due.refreshInMs).toBeGreaterThan(9 * 60_000);
  expect(due.refreshInMs).toBeLessThanOrEqual(10 * 60_000);
  await f.db.insert(agentRequests).values({
    ...ref,
    sessionKey: "routine:target",
    turnId: turn.id,
    kind: "question",
    mode: "async",
    payload: askRequestPayload(agentAsk.parse({ question: "Continue?" })),
    expiresAt: new Date(Date.now() + 60_000),
  });
  const measured = await measureDatabaseWork(() => statusViews(f.db, owner));
  expect(measured.result[0]).toMatchObject({ state: "needs_you" });
  expect(measured.result[0]!.refreshInMs).toBeLessThanOrEqual(60_000);
  expect(measured.result[0]!.refreshInMs).toBeGreaterThan(50_000);
  expect(measured.statements).toBe(2);
  const needsYou = await work.listNeedsYou();
  expect(needsYou.requests).toHaveLength(1);
  expect(needsYou.refreshInMs).toBeLessThanOrEqual(60_000);
});

test("status is derived from queued items, live turns and turns that need the owner", async () => {
  const { agent, alice, dm, owner } = await agentWorkFixture(f);
  const work = await ownerAgentWork(f.db, owner);
  expect((await work.listStatus())[0]).toMatchObject({ state: "idle", queuedCount: 0 });
  await alice.sendMessage(dm.id, "Summarize the week");
  expect((await work.listStatus())[0]).toMatchObject({
    state: "queued",
    queuedCount: 1,
    device: { id: agent.device.id },
  });
  const turn = await insertTurn(f.db, agent, routineTurn(null));
  await f.db.update(agentTurns).set({ activity: "Reading" }).where(eq(agentTurns.id, turn.id));
  expect((await work.listStatus())[0]).toMatchObject({ state: "working", activity: "Reading" });
  await f.db
    .update(agentTurns)
    .set({ status: "needs_attention", attentionReason: "unfinished_tool" })
    .where(eq(agentTurns.id, turn.id));
  expect((await work.listStatus())[0]).toMatchObject({ state: "needs_you", activity: null });
  const needsYou = await work.listNeedsYou();
  expect(needsYou).not.toHaveProperty("agents");
  expect(needsYou.turns).toEqual([
    expect.objectContaining({ id: turn.id, attentionReason: "unfinished_tool", place: null }),
  ]);
});

test("after the owner leaves the live conversation, status and needs-you show no place or activity", async () => {
  const { agent, alice, owner, shared, root } = await sharedThread();
  const work = await ownerAgentWork(f.db, owner);
  const turn = await insertTurn(f.db, agent, threadTurn(shared.id, root.id));
  await f.db
    .update(agentTurns)
    .set({
      activity: "Reading the secret launch notes",
      quotaFailure: { poolId: "secret allowance", meterId: "weekly" },
    })
    .where(eq(agentTurns.id, turn.id));
  expect((await work.listStatus())[0]).toMatchObject({
    liveConversationId: shared.id,
    liveThreadId: root.id,
    activity: "Reading the secret launch notes",
  });
  await f.db.insert(agentWorkItems).values({
    organizationId: f.orgA,
    userAgentId: agent.agentId,
    agentActorEntityId: agent.actorId,
    ownerUserId: "alice",
    sessionId: turn.sessionId,
    source: "owner_message",
    sourceRef: {
      source: "owner_message",
      messageId: root.id,
      conversationId: shared.id,
      threadId: root.id,
    },
    lane: "owner",
    dedupeKey: crypto.randomUUID(),
    availableAt: new Date(),
    deadlineAt: new Date(),
    status: "uncertain",
    steered: true,
    turnId: turn.id,
  });
  expect((await work.listNeedsYou()).items[0]?.place).toEqual({
    conversationId: shared.id,
    threadId: root.id,
  });

  await alice.leaveConversation(shared.id);
  const hidden = { liveConversationId: null, liveThreadId: null, activity: null };
  expect((await work.listStatus())[0]).toMatchObject(hidden);
  await f.db
    .update(agentTurns)
    .set({ status: "needs_attention", attentionReason: "uncertain_input" })
    .where(eq(agentTurns.id, turn.id));
  const needsYou = await work.listNeedsYou();
  expect((await work.listStatus())[0]).toMatchObject({ ...hidden, state: "needs_you" });
  expect(needsYou.turns[0]?.place).toBeNull();
  expect(needsYou.turns[0]?.quotaFailure).toBeNull();
  expect(needsYou.items[0]?.place).toBeNull();
  const text = JSON.stringify([await work.listStatus(), needsYou]);
  for (const secret of ["secret", shared.id, root.id]) expect(text).not.toContain(secret);
});

test("a live turn without a place keeps its activity", async () => {
  const { agent, owner } = await agentWorkFixture(f);
  const work = await ownerAgentWork(f.db, owner);
  const turn = await insertTurn(f.db, agent, routineTurn(null));
  await f.db
    .update(agentTurns)
    .set({ activity: "Running the weekly routine", createdAt: new Date("2026-01-01T00:00:00Z") })
    .where(eq(agentTurns.id, turn.id));
  const older = await insertTurn(f.db, agent, routineTurn(null));
  await f.db
    .update(agentTurns)
    .set({
      activity: "Older activity",
      createdAt: new Date("2025-01-01T00:00:00Z"),
    })
    .where(eq(agentTurns.id, older.id));
  const latestSessionUpdate = new Date("2027-01-01T00:00:00Z");
  await f.db
    .update(agentSessions)
    .set({ updatedAt: new Date("2026-01-02T00:00:00Z") })
    .where(eq(agentSessions.id, turn.sessionId));
  await f.db
    .update(agentSessions)
    .set({ updatedAt: latestSessionUpdate })
    .where(eq(agentSessions.id, older.sessionId));
  expect((await work.listStatus())[0]).toMatchObject({
    state: "working",
    liveConversationId: null,
    activity: "Running the weekly routine",
    updatedAt: latestSessionUpdate.toISOString(),
  });
});
