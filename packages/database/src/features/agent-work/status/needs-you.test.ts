import { needsYouItems, sessionKeys } from "@substrate/contracts/agent-work";

import { measureDatabaseWork } from "../../../measurement";
import { actors, agentRequests, agentSessions, agentTurns, userAgents } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import {
  attentionScenario,
  needsAttentionTurns,
  orgC,
  orgD,
  requestRow,
  uncertainItems,
} from "../../../testing/agent-work/attention";
import { dmTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { needsYouKeys, queryNeedsYou } from "./needs-you";
import { statusViews } from "./status";
import { expect, test } from "bun:test";
import { eq, inArray, sql } from "drizzle-orm";

const f = setupDatabase();
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** The keys the Needs you list shows, as attention counted them before `needsYouKeys`. */
async function listedKeys(userId: string, organizationId: string) {
  const identity = { userId, organizationId };
  const { requests, turns, items, agents } = needsYouItems(
    await queryNeedsYou(f.db, identity),
    await statusViews(f.db, identity),
  );
  return [
    ...requests.map((request) => `request:${request.id}`),
    ...turns.map((turn) => `turn:${turn.id}`),
    ...items.map((item) => `item:${item.id}`),
    ...agents.map((agent) => `agent:${agent.userAgentId}`),
  ].map((key) => `${organizationId} ${key}`);
}

async function sqlKeys(userId: string, organizationIds: string[]) {
  const rows = await f.db.execute<{ organization_id: string; key: string }>(
    needsYouKeys(userId, organizationIds),
  );
  return rows.map((row) => `${row.organization_id} ${row.key}`);
}

const sorted = (keys: string[]) => [...new Set(keys)].toSorted();
const agentIn = (userId: string, name: string) => ownedAgent(f, userId, name);

test("the Needs you list reads its work without deriving agent status", async () => {
  const { fixture } = await attentionScenario(f);
  const root = await fixture.alice.sendMessage(fixture.dm.id, "Please help");
  const asked = await fixture.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Which week?", ask: { question: "Which week?" } },
    threadTurn(fixture.dm.id, root.id),
  );
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() =>
    queryNeedsYou(recorded.db, { userId: "alice", organizationId: f.orgA }),
  );
  expect(measured.result.requests.map((request) => request.id)).toContain(asked.questionId!);
  // The status list derives agents from open requests and turns; clients read it themselves.
  expect(recorded.queries.filter((query) => query.includes("open_request_count"))).toEqual([]);
  // Requests, attention turns, uncertain items and the places' visibility. Baseline: 6, with the
  // status list's agents, sessions and their visibility.
  expect(measured.statements).toBeLessThanOrEqual(4);
});

test("needsYouKeys returns exactly the keys of the Needs you list", async () => {
  const { fixture, agent, agentB, ops, listed } = await attentionScenario(f);
  // This turn must fall out of the newest 100 when the reset turn is added, regardless of UUIDs.
  await f.db
    .update(agentTurns)
    .set({ createdAt: new Date(Date.now() - 60_000) })
    .where(eq(agentTurns.id, listed[0]!.id));
  const { alice, call, propose } = fixture;
  const root = await alice.sendMessage(fixture.dm.id, "Please help");

  // Requests of each kind, answerable or not.
  const question = (body: string) =>
    call(
      "reply",
      { requestId: crypto.randomUUID(), body, ask: { question: body } },
      threadTurn(fixture.dm.id, root.id),
    );
  await question("Which week?");
  const cancelledQuestion = (await question("Which day?")).questionId!;
  const channel = await alice.createConversation({ kind: "channel", name: "Proposals" });
  const proposals = await alice.sendMessage(channel.id, "Proposals here");
  const proposal = (body: string) =>
    propose(
      "reply",
      {
        requestId: crypto.randomUUID(),
        body,
        to: { conversationId: channel.id, threadId: proposals.id },
      },
      dmTurn(fixture.dm.id, "unattended"),
    );
  const cancelledProposal = await proposal("Cancelled");
  const expiredProposal = await proposal("Expired");
  await f.db
    .update(agentRequests)
    .set({ status: "cancelled" })
    .where(inArray(agentRequests.id, [cancelledQuestion, cancelledProposal]));
  await f.db
    .update(agentRequests)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(agentRequests.id, expiredProposal));

  // More than 100 open requests and uncertain items, so the newest-100 limit applies to each kind.
  const bulk = await agentIn("alice", "Bulk");
  await f.db.insert(agentRequests).values(
    Array.from({ length: 101 }, (_, index) => ({
      ...requestRow(bulk, `bulk-${index}`),
      createdAt: daysAgo(2),
    })),
  );
  await uncertainItems(f, agent, listed[0]!.sessionId, null, { count: 101, at: daysAgo(2) });

  // An agent that needs Alice only for a request the list does not show.
  const quiet = await agentIn("alice", "Quiet");
  await f.db.insert(agentRequests).values({ ...requestRow(quiet, "quiet"), createdAt: daysAgo(3) });
  // A deleted agent with the same: its status is no longer listed.
  const gone = await agentIn("alice", "Gone");
  await f.db.insert(agentRequests).values({ ...requestRow(gone, "gone"), createdAt: daysAgo(3) });
  await f.db
    .update(userAgents)
    .set({ deletedAt: new Date() })
    .where(eq(userAgents.id, gone.agentId));
  // An unlisted turn whose uncertain item is listed on its own.
  const late = await agentIn("alice", "Late");
  const [lateTurn] = await needsAttentionTurns(f, late, 1, daysAgo(1), null);
  await uncertainItems(f, late, lateTurn!.sessionId, lateTurn!.id);

  // Work of an agent whose actor is disabled.
  const paused = await agentIn("alice", "Paused");
  await f.db.insert(agentRequests).values(requestRow(paused, "paused"));
  const [pausedTurn] = await needsAttentionTurns(f, paused, 1, new Date(), null);
  await uncertainItems(f, paused, pausedTurn!.sessionId, null);
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(eq(actors.entityId, paused.actorId));

  // A turn in the agent's memory session, and one from before its session was reset.
  const keeper = await agentIn("alice", "Keeper");
  await needsAttentionTurns(f, keeper, 1, new Date(), null, {
    key: sessionKeys.memory(keeper.agentId),
    kind: "unattended",
    origin: null,
  });
  const reset = await agentIn("alice", "Reset");
  const [resetTurn] = await needsAttentionTurns(f, reset, 1, new Date(), null);
  await f.db
    .update(agentSessions)
    .set({ resetGeneration: 3 })
    .where(eq(agentSessions.id, resetTurn!.sessionId));
  // The newest turn is listed, so its uncertain item is shown with it, not on its own.
  await uncertainItems(f, reset, resetTurn!.sessionId, resetTurn!.id);

  // Workspace B: a request beside the agent's turn there.
  await f.db.insert(agentRequests).values(requestRow(agentB, "b-open"));

  const organizations = [f.orgA, f.orgB, orgC, orgD];
  const perOrganization = new Map<string, string[]>();
  for (const organizationId of organizations) {
    const expected = sorted(await listedKeys("alice", organizationId));
    perOrganization.set(organizationId, expected);
    expect(sorted(await sqlKeys("alice", [organizationId]))).toEqual(expected);
  }
  expect(sorted(await sqlKeys("alice", organizations))).toEqual(
    sorted([...perOrganization.values()].flat()),
  );
  expect(sorted(await sqlKeys("bob", [f.orgA, f.orgB]))).toEqual(
    sorted([...(await listedKeys("bob", f.orgA)), ...(await listedKeys("bob", f.orgB))]),
  );

  // The fixture reaches every rule: both limits, and agents shown only through their status.
  const keysA = perOrganization.get(f.orgA)!;
  const count = (kind: string) =>
    keysA.filter((key) => key.startsWith(`${f.orgA} ${kind}:`)).length;
  // One of the newest 100 items is shown with its listed turn.
  expect([count("request"), count("turn"), count("item")]).toEqual([100, 100, 99]);
  expect(keysA).toContain(`${f.orgA} agent:${quiet.agentId}`);
  expect(keysA).toContain(`${f.orgA} agent:${ops.agentId}`);
  expect(keysA).not.toContain(`${f.orgA} agent:${gone.agentId}`);
  expect(keysA).toContain(`${f.orgA} turn:${resetTurn!.id}`);
  expect(perOrganization.get(f.orgB)).toHaveLength(2);
});
