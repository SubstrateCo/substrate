import { sessionKeys, type AgentPresenceView } from "@substrate/contracts/agent-work";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { registerDevice } from "../../../core/devices/repository";
import { commit } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import { measureDatabaseWork } from "../../../measurement";
import { createRepositories } from "../../../repositories";
import { agentSessions, agentTurns, messagingMessages } from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { dmTurn, insertTurn, routineTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { receivesChange } from "../../../testing/realtime";
import { sweepExpiredLeases } from "../host/leases/lease";
import { leaseGraceMs, leaseMs } from "../host/leases/lease-time";
import { conversationWork } from "../owner/views";
import { recordTurnSources } from "../turns/turn-sources";
import { conversationPresence } from "./presence";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

const bobIdentity = { userId: "bob", organizationId: "org-a" };
const outsiderIdentity = { userId: "outsider", organizationId: "org-b" };

const finished = {
  status: "completed" as const,
  outcome: null,
  error: null,
  attentionReason: null,
  interruption: null,
  consumedItemIds: [],
  stillQueuedItemIds: [],
  usage: null,
};

const presenceHint = (conversationId: string): RealtimeHint => ({
  audience: realtimeKeys.conversation(conversationId),
  domain: "messaging",
  scope: "agent-presence",
  conversationId,
});

const presenceHints = (hints: RealtimeHint[]) =>
  hints.filter((hint) => hint.domain === "messaging" && hint.scope === "agent-presence");

/** Alice's agent, a channel Alice shares with Bob and with the outsider's organization. */
async function presence() {
  const x = await hostFixture(f);
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Launch",
    emails: ["bob@example.com", "outside@example.com"],
  });
  const root = await x.alice.sendMessage(channel.id, "Plan the launch");
  const bob = await ownerAgentWork(f.db, bobIdentity);
  const owner = await ownerAgentWork(f.db, x.owner);
  const host = await hostWork(f.db, x.agent.identity);
  /** A claimed turn of Alice's agent in the channel's thread. */
  const claimThreadTurn = async () => {
    const session = await x.session({
      key: sessionKeys.thread(root.id),
      kind: "thread",
      origin: { conversationId: channel.id, threadId: root.id },
    });
    await x.item(session, {
      source: "owner_message",
      messageId: root.id,
      conversationId: channel.id,
      threadId: root.id,
    });
    const [claimed] = await x.claim();
    return claimed!.turn.id;
  };
  const startedThreadTurn = async () => {
    const turnId = await claimThreadTurn();
    await host.start(turnId, { attempt: 1, droppedItemIds: [] });
    return turnId;
  };
  return { ...x, channel, root, bob, owner, host, claimThreadTurn, startedThreadTurn };
}

test("a member sees another member's agent working in a channel, with its anchor and thread", async () => {
  const x = await presence();
  const turn = await insertTurn(f.db, x.agent, threadTurn(x.channel.id, x.root.id));
  const earlier = await x.alice.sendMessage(x.channel.id, "First source", x.root.id);
  const newest = await x.alice.sendMessage(x.channel.id, "Newest source", x.root.id);
  const elsewhere = await x.alice.sendMessage(x.dm.id, "A newer source in another conversation");
  await recordTurnSources(f.db, turn, [
    { messageId: earlier.id, conversationId: x.channel.id },
    { messageId: newest.id, conversationId: x.channel.id },
    { messageId: elsewhere.id, conversationId: x.dm.id },
  ]);
  const running: AgentPresenceView = {
    agent: { actorId: x.agent.actorId, name: "Research", avatar: "100000" },
    anchorMessageId: newest.id,
    threadId: x.root.id,
    status: "running",
  };
  // Exactly these fields: no turn, session, activity or other owner-only data.
  expect((await x.bob.conversationWork(x.channel.id)).presence).toStrictEqual([running]);
  await f.db.update(agentTurns).set({ status: "waiting" }).where(eq(agentTurns.id, turn.id));
  expect((await x.bob.conversationWork(x.channel.id)).presence).toStrictEqual([
    { ...running, status: "waiting" },
  ]);
  // The owner sees their own agent's work in `turns`, not as presence.
  const own = await x.owner.conversationWork(x.channel.id);
  expect(own.presence).toEqual([]);
  expect(own.turns.map((row) => row.id)).toEqual([turn.id]);
});

test("a member of a connected organization in a shared channel sees the agent too", async () => {
  const x = await presence();
  const turn = await insertTurn(f.db, x.agent, threadTurn(x.channel.id, x.root.id));
  const outsider = await ownerAgentWork(f.db, outsiderIdentity);
  expect((await outsider.conversationWork(x.channel.id)).presence).toEqual([
    {
      agent: { actorId: x.agent.actorId, name: "Research", avatar: "100000" },
      anchorMessageId: null,
      threadId: x.root.id,
      status: "running",
    },
  ]);
  // The presence hint's audience reaches them in their own workspace.
  expect(
    await receivesChange(f.db, outsiderIdentity, realtimeKeys.conversation(x.channel.id)),
  ).toBe(true);
  await f.db.update(agentTurns).set({ status: "completed" }).where(eq(agentTurns.id, turn.id));
  expect((await outsider.conversationWork(x.channel.id)).presence).toEqual([]);
});

test("the owner sees their own agent as presence from another workspace", async () => {
  const x = await presence();
  await insertTurn(f.db, x.agent, threadTurn(x.channel.id, x.root.id));
  // The owner views of workspace B hold no work of an agent of workspace A.
  const from = (organizationId: string) =>
    conversationPresence(f.db, { userId: "alice", organizationId }, x.channel.id);
  expect(await from(f.orgB)).toEqual([
    expect.objectContaining({ agent: expect.objectContaining({ actorId: x.agent.actorId }) }),
  ]);
  expect(await from(f.orgA)).toEqual([]);
});

test("work that posts to the conversation shows the destination thread", async () => {
  const x = await presence();
  await insertTurn(
    f.db,
    x.agent,
    routineTurn({ conversationId: x.channel.id, threadId: x.root.id }),
  );
  expect((await x.bob.conversationWork(x.channel.id)).presence).toEqual([
    expect.objectContaining({ threadId: x.root.id, anchorMessageId: null }),
  ]);
});

test("DM presence follows the thread source rather than the shared DM session", async () => {
  const x = await presence();
  const dm = await x.alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await x.alice.sendMessage(dm.id, "Investigate this");
  const reply = await x.alice.sendMessage(dm.id, "Start here", root.id);
  const turn = await insertTurn(f.db, x.agent, dmTurn(dm.id));
  await recordTurnSources(f.db, turn, [{ messageId: reply.id, conversationId: dm.id }]);
  expect((await x.bob.conversationWork(dm.id)).presence).toStrictEqual([
    {
      agent: { actorId: x.agent.actorId, name: "Research", avatar: "100000" },
      anchorMessageId: reply.id,
      threadId: root.id,
      status: "running",
    },
  ]);
});

test("DM presence follows admitted input before the host records its sources", async () => {
  const x = await presence();
  const dm = await x.alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await x.alice.sendMessage(dm.id, "Investigate this");
  const reply = await x.alice.sendMessage(dm.id, "Start here", root.id);
  const session = await x.session({
    key: sessionKeys.dm(dm.id),
    kind: "dm",
    origin: { conversationId: dm.id, threadId: null },
  });
  await x.item(session, {
    source: "owner_message",
    conversationId: dm.id,
    messageId: reply.id,
    threadId: root.id,
  });
  const [claimed] = await x.claim();
  await x.host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  expect((await x.bob.conversationWork(dm.id)).presence).toEqual([
    expect.objectContaining({ threadId: root.id, anchorMessageId: null }),
  ]);
});

test("presence follows the published reply instead of a different source thread", async () => {
  const x = await presence();
  const source = await x.alice.sendMessage(x.channel.id, "Start here", x.root.id);
  const destination = await x.alice.sendMessage(x.channel.id, "Publish here");
  const turn = await insertTurn(f.db, x.agent, threadTurn(x.channel.id, x.root.id));
  await recordTurnSources(f.db, turn, [{ messageId: source.id, conversationId: x.channel.id }]);
  await f.db.insert(messagingMessages).values({
    conversationId: x.channel.id,
    authorActorEntityId: x.agent.actorId,
    authorOrganizationId: f.orgA,
    body: "Progress",
    threadId: destination.id,
    originTurnId: turn.id,
  });
  expect((await x.bob.conversationWork(x.channel.id)).presence).toEqual([
    expect.objectContaining({ threadId: destination.id }),
  ]);
});

test("a turn's start, pause, resume and end each hint the conversation once", async () => {
  const x = await presence();
  const turnId = await x.claimThreadTurn();
  // A claimed turn is not working yet.
  expect((await x.bob.conversationWork(x.channel.id)).presence).toEqual([]);
  const started = await x.host.start(turnId, { attempt: 1, droppedItemIds: [] });
  expect(presenceHints(started.hints)).toEqual([presenceHint(x.channel.id)]);
  const progress = (input: { activity?: string; state?: "waiting" | "running" }) =>
    x.host.progress(turnId, { attempt: 1, consumedItemIds: [], ...input });
  // Activity text is not presence.
  expect(presenceHints((await progress({ activity: "Reading" })).hints)).toEqual([]);
  expect(presenceHints((await progress({ state: "waiting" })).hints)).toEqual([
    presenceHint(x.channel.id),
  ]);
  expect((await x.bob.conversationWork(x.channel.id)).presence).toEqual([
    expect.objectContaining({ status: "waiting" }),
  ]);
  // The same state again changes nothing.
  expect(presenceHints((await progress({ state: "waiting" })).hints)).toEqual([]);
  expect(presenceHints((await progress({ state: "running" })).hints)).toEqual([
    presenceHint(x.channel.id),
  ]);
  const ended = await x.host.finish(turnId, { attempt: 1, ...finished });
  expect(presenceHints(ended.hints)).toEqual([presenceHint(x.channel.id)]);
  expect((await x.bob.conversationWork(x.channel.id)).presence).toEqual([]);
});

test("a stop hints the conversation once, and the stopped turn's end does not hint again", async () => {
  const x = await presence();
  const turnId = await x.startedThreadTurn();
  const stopped = await x.owner.stopTurn(turnId);
  expect(presenceHints(stopped.hints)).toEqual([presenceHint(x.channel.id)]);
  expect((await x.bob.conversationWork(x.channel.id)).presence).toEqual([]);
  const ended = await x.host.finish(turnId, { attempt: 1, ...finished, status: "cancelled" });
  expect(ended.result.status).toBe("cancelled");
  expect(presenceHints(ended.hints)).toEqual([]);
});

test("a recovery of a working turn hints the conversation once", async () => {
  const x = await presence();
  const turnId = await x.startedThreadTurn();
  const recovered = await x.host.recover(turnId, { attempt: 1, unfinishedTool: false });
  expect(presenceHints(recovered.hints)).toEqual([presenceHint(x.channel.id)]);
});

test("a lease sweep of a working turn hints the conversation once; of a claimed turn, not", async () => {
  const x = await presence();
  const turnId = await x.startedThreadTurn();
  const gone = new Date(Date.now() + leaseMs + leaseGraceMs + 60_000);
  const swept = await commit(f.db, (tx) => sweepExpiredLeases(tx, gone));
  expect(swept.result).toBe(1);
  expect((await x.turnRow(turnId)).status).toBe("interrupted");
  expect(presenceHints(swept.hints)).toEqual([presenceHint(x.channel.id)]);

  const claimed = await x.claimThreadTurn();
  const later = new Date(gone.getTime() + leaseMs + leaseGraceMs + 60_000);
  const requeued = await commit(f.db, (tx) => sweepExpiredLeases(tx, later));
  expect((await x.turnRow(claimed)).status).toBe("cancelled");
  expect(presenceHints(requeued.hints)).toEqual([]);
});

test("moving the agent ends its working turn and hints the conversation once", async () => {
  const x = await presence();
  await x.startedThreadTurn();
  const installationId = crypto.randomUUID();
  await registerDevice(f.db, "alice", { installationId, name: "Desktop", platform: "linux" });
  const owner = await createRepositories(f.db).forOwnerSession({ userId: "alice", installationId });
  const moved = await owner.agents.setHomeDevice(x.agent.agentId);
  expect(presenceHints(moved.hints)).toEqual([presenceHint(x.channel.id)]);
});

test("work whose session has no conversation sends no presence hint", async () => {
  const x = await presence();
  const turn = await insertTurn(f.db, x.agent, routineTurn(null));
  const progressed = await x.host.progress(turn.id, {
    attempt: 1,
    consumedItemIds: [],
    state: "waiting",
  });
  expect(progressed.result).toEqual({ status: "waiting" });
  expect(presenceHints(progressed.hints)).toEqual([]);
  const ended = await x.host.finish(turn.id, { attempt: 1, ...finished });
  expect(ended.result.status).toBe("completed");
  expect(presenceHints(ended.hints)).toEqual([]);
});

test("presence reads the live turns, not the conversation's or the workspace's history", async () => {
  const x = await presence();
  const live = await insertTurn(f.db, x.agent, threadTurn(x.channel.id, x.root.id));
  const elsewhere = await insertTurn(f.db, x.agent, routineTurn(null));
  const history = (turn: typeof live) =>
    Array.from({ length: 3_000 }, (_, index) => ({
      ...turn,
      id: undefined,
      status: "completed" as const,
      createdAt: new Date(Date.now() - (index + 1) * 60_000),
    }));
  const rows = [...history(live), ...history(elsewhere)];
  for (let start = 0; start < rows.length; start += 1_000)
    await f.db.insert(agentTurns).values(rows.slice(start, start + 1_000));
  // Sessions of other conversations.
  const [session] = await f.db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.id, elsewhere.sessionId));
  await f.db.insert(agentSessions).values(
    Array.from({ length: 3_000 }, () => ({
      ...session!,
      id: undefined,
      key: sessionKeys.dm(crypto.randomUUID()),
      kind: "dm" as const,
      originConversationId: x.dm.id,
    })),
  );
  await f.db.execute(sql`ANALYZE agent_turns`);
  await f.db.execute(sql`ANALYZE agent_sessions`);
  const recorded = recordQueries();
  expect(await conversationPresence(recorded.db, bobIdentity, x.channel.id)).toHaveLength(1);
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  // 6,002 turns, 3,001 of them in this conversation's session, 2 live; 3,003 sessions.
  const visited = (table: string) => rowsVisited(plan, (node) => node["Relation Name"] === table);
  expect(visited("agent_turns")).toBeLessThan(10);
  expect(visited("agent_sessions")).toBeLessThan(10);
});

test("conversation work reads presence in one statement", async () => {
  const x = await presence();
  await insertTurn(f.db, x.agent, threadTurn(x.channel.id, x.root.id));
  const read = (userId: string) =>
    measureDatabaseWork(() =>
      conversationWork(
        new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
        { userId, organizationId: f.orgA },
        x.channel.id,
      ),
    );
  // Bob has no sessions here: the visibility probe, his sessions, his requests and presence.
  // Baseline: 3, without presence.
  const member = await read("bob");
  expect(member.result.presence).toHaveLength(1);
  expect(member.statements).toBe(4);
  // Alice owns the turn: her sessions, items, turns and their details. Baseline: 11.
  const own = await read("alice");
  expect(own.result.turns).toHaveLength(1);
  expect(own.statements).toBe(12);
});
