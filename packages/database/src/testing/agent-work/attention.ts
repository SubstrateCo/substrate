import { sessionKeys } from "@substrate/contracts/agent-work";

import {
  ensureHumanActor,
  ensureUserAgentActor,
} from "../../core/actors/provisioning/provisioning";
import {
  actors,
  agentRequests,
  agentTurns,
  agentWorkItems,
  member,
  organization,
  organizationApps,
  userAgents,
} from "../../schema";
import type { setupDatabase } from "../database/database";
import { agentWorkFixture, deviceAgentWork, ownerAgentWork } from "./agent-work";
import { ownedAgent } from "./agents";
import { dmTurn, insertTurn, routineTurn, type TurnSpec } from "./turns";
import { and, eq, sql } from "drizzle-orm";

type Fixture = ReturnType<typeof setupDatabase>;
export type AttentionAgent = Awaited<ReturnType<typeof ownedAgent>>;

export const orgC = "org-c";
export const orgD = "org-d";

export const approval = {
  type: "approval" as const,
  title: "Allow command?",
  detail: "Run the requested command",
  options: [
    { id: "allow", label: "Approve", style: "approve" as const },
    { id: "deny", label: "Decline", style: "deny" as const },
  ],
};

export function requestRow(agent: AttentionAgent, nativeRequestId: string) {
  return {
    organizationId: agent.identity.organizationId,
    userAgentId: agent.agentId,
    ownerUserId: agent.identity.userId,
    agentActorEntityId: agent.actorId,
    sessionKey: sessionKeys.routine(crypto.randomUUID()),
    turnId: crypto.randomUUID(),
    kind: "permission" as const,
    mode: "blocking" as const,
    nativeRequestId,
    payload: approval,
  };
}

/** Inserts `count` turns that need attention in one session, all created at `at`. */
export async function needsAttentionTurns(
  f: Fixture,
  agent: AttentionAgent,
  count: number,
  at: Date,
  origin: string | null,
  spec: TurnSpec = routineTurn(null),
) {
  const placed = origin ? { ...spec, origin: { conversationId: origin, threadId: null } } : spec;
  const waiting = {
    status: "needs_attention" as const,
    leaseDeviceId: null,
    leaseExpiresAt: null,
    createdAt: at,
  };
  const first = await insertTurn(f.db, agent, placed);
  await f.db.update(agentTurns).set(waiting).where(eq(agentTurns.id, first.id));
  const rest = Array.from({ length: count - 1 }, () => ({
    ...first,
    ...waiting,
    id: crypto.randomUUID(),
    folderKey: `test:${crypto.randomUUID()}`,
  }));
  if (rest.length) await f.db.insert(agentTurns).values(rest);
  return f.db
    .select({ id: agentTurns.id, sessionId: agentTurns.sessionId })
    .from(agentTurns)
    .where(eq(agentTurns.sessionId, first.sessionId));
}

export async function uncertainItems(
  f: Fixture,
  agent: AttentionAgent,
  sessionId: string,
  turnId: string | null,
  { count = 1, at = new Date() }: { count?: number; at?: Date } = {},
) {
  await f.db.insert(agentWorkItems).values(
    Array.from({ length: count }, () => ({
      organizationId: agent.identity.organizationId,
      userAgentId: agent.agentId,
      agentActorEntityId: agent.actorId,
      ownerUserId: agent.identity.userId,
      sessionId,
      source: "recovery" as const,
      sourceRef: { source: "recovery" as const, turnId: turnId ?? crypto.randomUUID() },
      lane: "system" as const,
      dedupeKey: crypto.randomUUID(),
      availableAt: at,
      deadlineAt: at,
      status: "uncertain" as const,
      turnId,
      createdAt: at,
    })),
  );
}

/**
 * Alice in four workspaces, with agent work, unread messages and notifications that test every
 * attention rule. `summary-organizations.test.ts` lists what each workspace counts.
 */
export async function attentionScenario(f: Fixture) {
  const fixture = await agentWorkFixture(f);
  const { agent, alice, propose } = fixture;
  await f.db.insert(organization).values([
    { id: orgC, name: "C", slug: "c" },
    { id: orgD, name: "D", slug: "d" },
  ]);
  await f.db.insert(member).values([
    { id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" },
    { id: "alice-c", userId: "alice", organizationId: orgC, role: "admin" },
    { id: "alice-d", userId: "alice", organizationId: orgD, role: "member" },
    { id: "outsider-c", userId: "outsider", organizationId: orgC, role: "owner" },
  ]);
  await ensureHumanActor(f.db, { userId: "alice", organizationId: f.orgB });
  // Alice has no actor in C yet: reading attention provisions it.
  const disabled = await ensureHumanActor(f.db, { userId: "alice", organizationId: orgD });
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(eq(actors.entityId, disabled.entityId));

  // Workspace A, agent requests: open, proposed into a channel Alice then left, answered, expired.
  const device = await deviceAgentWork(f.db, agent.identity);
  const turnId = (await fixture.turn(dmTurn(fixture.dm.id))).turnId;
  const open = (nativeRequestId: string) =>
    device.openRequest({
      turnId,
      epoch: 0,
      kind: "permission",
      mode: "blocking",
      nativeRequestId,
      conversationId: fixture.dm.id,
      payload: approval,
    });
  await open("open");
  const answered = (await open("answered")).result;
  await (
    await ownerAgentWork(f.db, fixture.owner)
  ).respondToRequest(answered.id, { type: "approval", optionId: "deny" });
  const expired = (await open("expired")).result;
  await f.db
    .update(agentRequests)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(agentRequests.id, expired.id));
  const left = await alice.createConversation({ kind: "channel", name: "Left" });
  await alice.addMembers(left.id, ["bob@example.com"]);
  await propose(
    "reply",
    { requestId: crypto.randomUUID(), body: "Summary", to: { conversationId: left.id } },
    dmTurn(fixture.dm.id, "unattended"),
  );
  await alice.leaveConversation(left.id, "bob");

  // A deleted agent's open request still needs Alice; the agent itself is no longer listed.
  const deleted = await ownedAgent(f, "alice", "Retired");
  await f.db.insert(agentRequests).values(requestRow(deleted, "retired"));
  await f.db
    .update(userAgents)
    .set({ deletedAt: new Date() })
    .where(eq(userAgents.id, deleted.agentId));

  // The newest 100 turns are listed; an older agent's turn is counted through its agent status.
  const hidden = await f
    .messaging("bob")
    .createConversation({ kind: "channel", name: "Bob only", private: true });
  const listed = await needsAttentionTurns(f, agent, 100, new Date(), hidden.id);
  const ops = await ownedAgent(f, "alice", "Ops");
  await needsAttentionTurns(f, ops, 1, new Date(Date.now() - 86_400_000), null);
  await uncertainItems(f, agent, listed[0]!.sessionId, listed[0]!.id);
  await uncertainItems(f, agent, listed[0]!.sessionId, null);

  // Another person's agent work in the same workspace.
  const bobAgent = await ownedAgent(f, "bob", "Bob's");
  await f.db.insert(agentRequests).values(requestRow(bobAgent, "bob"));
  await needsAttentionTurns(f, bobAgent, 1, new Date(), null);

  // Workspace A, an unread message and a record notification.
  const dm = await f.messaging("bob").createConversation({
    kind: "dm",
    emails: ["alice@example.com"],
  });
  await f.messaging("bob").sendMessage(dm.id, "Hello Alice");
  const bobRecords = f.forActor(f.bob);
  const project = await bobRecords.projects.create({ name: "Shared" });
  const aliceActor = (await ensureHumanActor(f.db, { userId: "alice", organizationId: f.orgA }))
    .entityId;
  await bobRecords.permissions.grant({
    entityId: project.entityId,
    actorEntityId: aliceActor,
    level: "edit",
  });
  await bobRecords.tasks.create({
    projectEntityId: project.entityId,
    title: "Review",
    assigneeActorEntityId: aliceActor,
  });

  // Workspace B: the same agent waits there too; a task arrives in a disabled app.
  const agentInB = await ensureUserAgentActor(f.db, {
    organizationId: f.orgB,
    userId: "alice",
    userAgentId: agent.agentId,
  });
  const agentB = {
    ...agent,
    actorId: agentInB.entityId,
    identity: { ...agent.identity, organizationId: f.orgB },
  };
  await needsAttentionTurns(f, agentB, 1, new Date(), null);
  const outsiderB = f.messaging("outsider", f.orgB);
  const channelB = await outsiderB.createConversation({ kind: "channel", name: "B" });
  await outsiderB.addMembers(channelB.id, ["alice@example.com"]);
  await outsiderB.sendMessage(channelB.id, "Hello from B");
  const aliceInB = (await ensureHumanActor(f.db, { userId: "alice", organizationId: f.orgB }))
    .entityId;
  const outsiderRecords = f.forActor(f.outsider, f.orgB);
  const projectB = await outsiderRecords.projects.create({ name: "B work" });
  await outsiderRecords.permissions.grant({
    entityId: projectB.entityId,
    actorEntityId: aliceInB,
    level: "edit",
  });
  await outsiderRecords.tasks.create({
    projectEntityId: projectB.entityId,
    title: "In a disabled app",
    assigneeActorEntityId: aliceInB,
  });
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgB), eq(organizationApps.appId, "tasks")));

  // Workspace C: an admin role does not open a private channel.
  await ensureHumanActor(f.db, { userId: "outsider", organizationId: orgC });
  const outsiderC = f.messaging("outsider", orgC);
  const privateC = await outsiderC.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  await outsiderC.sendMessage(privateC.id, "Not for Alice");

  return { fixture, agent, agentB, ops, bobAgent, hidden, listed };
}
