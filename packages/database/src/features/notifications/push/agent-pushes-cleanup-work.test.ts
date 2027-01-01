import { collaborationLimits } from "@substrate/contracts/agent-work";
import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { ensureHumanActor } from "../../../core/actors/provisioning/provisioning";
import { agentRequests, agentTurns, member, organization, user, userAgents } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { attentionScenario, requestRow } from "../../../testing/agent-work/attention";
import { finishInput, hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { claimThreadReply } from "../../agent-work/admission/messages/decision";
import { finishHeldTurn, startTurn } from "../../agent-work/host/lifecycle/lifecycle";
import { agentWorkAlerts } from "../../attention/agent-alerts";
import { notificationPreferences } from "../preferences/preferences.schema";
import { deleteSettledAgentPushes } from "./agent-pushes";
import { agentPushes } from "./push.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const dueAt = new Date("2099-01-01T00:00:00Z");

async function addOwner(index: number) {
  const userId = `cleanup-owner-${index}`;
  await f.db.insert(user).values({
    id: userId,
    name: userId,
    email: `${userId}@example.com`,
    emailVerified: true,
  });
  // Pausing alerts must not make a waiting item's deduplication row disposable.
  await f.db.insert(notificationPreferences).values({ userId, pausedUntil: dueAt });
  return userId;
}

async function addWorkspace(index: number) {
  const organizationId = `cleanup-workspace-${index}`;
  await f.db.insert(organization).values({
    id: organizationId,
    name: organizationId,
    slug: organizationId,
  });
  return organizationId;
}

async function addWaitingPush(userId: string, organizationId: string) {
  await f.db.insert(member).values({
    id: `${userId}-${organizationId}`,
    userId,
    organizationId,
    role: "owner",
  });
  await ensureHumanActor(f.db, { userId, organizationId });
  const agent = await ownedAgent(f, userId, `Cleanup agent ${userId}`, organizationId);
  const [request] = await f.db
    .insert(agentRequests)
    .values(requestRow(agent, crypto.randomUUID()))
    .returning({ id: agentRequests.id });
  const row = { userId, organizationId, key: `request:${request!.id}`, pushDueAt: null };
  await f.db.insert(agentPushes).values(row);
  return row;
}

async function measureCleanup() {
  const waiting = await f.db.select().from(agentPushes).where(eq(agentPushes.pushAttempts, 0));
  const settled = waiting.map((row) => ({
    userId: row.userId,
    organizationId: row.organizationId,
    key: `request:${crypto.randomUUID()}`,
    pushDueAt: null,
    pushAttempts: 1,
  }));
  const unsent = settled.map((row) => ({
    ...row,
    key: `request:${crypto.randomUUID()}`,
    pushDueAt: dueAt,
    pushAttempts: 2,
  }));
  await f.db.insert(agentPushes).values([...settled, ...unsent]);
  const recorded = recordQueries();
  const deleted = await deleteSettledAgentPushes(recorded.db);
  const statements = recorded.queries.length;

  expect(deleted).toBe(settled.length);
  const remaining = await f.db
    .select({
      userId: agentPushes.userId,
      organizationId: agentPushes.organizationId,
      key: agentPushes.key,
      pushDueAt: agentPushes.pushDueAt,
    })
    .from(agentPushes);
  const expected = [
    ...waiting.map(({ userId, organizationId, key, pushDueAt }) => ({
      userId,
      organizationId,
      key,
      pushDueAt,
    })),
    ...unsent.map(({ userId, organizationId, key, pushDueAt }) => ({
      userId,
      organizationId,
      key,
      pushDueAt,
    })),
  ];
  expect(remaining.sort((a, b) => a.key.localeCompare(b.key))).toEqual(
    expected.sort((a, b) => a.key.localeCompare(b.key)),
  );
  // Each measurement starts with the same sent/pending distribution per waiting item.
  await f.db.delete(agentPushes).where(eq(agentPushes.pushAttempts, 2));
  return statements;
}

test("settled agent push cleanup has a fixed statement budget as owners grow", async () => {
  const organizationId = await addWorkspace(0);
  await addWaitingPush(await addOwner(0), organizationId);
  const oneOwner = await measureCleanup();
  for (let index = 1; index < 4; index++)
    await addWaitingPush(await addOwner(index), organizationId);
  const fourOwners = await measureCleanup();
  expect(oneOwner).toBeLessThanOrEqual(5);
  expect(fourOwners).toBeLessThanOrEqual(5);
});

test("settled agent push cleanup has a fixed statement budget as workspaces grow", async () => {
  const userId = await addOwner(0);
  await addWaitingPush(userId, await addWorkspace(0));
  const oneWorkspace = await measureCleanup();
  for (let index = 1; index < 4; index++) await addWaitingPush(userId, await addWorkspace(index));
  const fourWorkspaces = await measureCleanup();
  expect(oneWorkspace).toBeLessThanOrEqual(5);
  expect(fourWorkspaces).toBeLessThanOrEqual(5);
});

test("cleanup preserves the alert keys, list caps, fallback agents and collaboration revisions", async () => {
  const { agent, listed } = await attentionScenario(f);
  await f.db
    .update(agentTurns)
    .set({
      collaborationState: "active",
      collaborationDeliveries: collaborationLimits.deliveries,
      collaborationRevision: 3,
    })
    .where(eq(agentTurns.id, listed[0]!.id));
  const requests = await f.db
    .insert(agentRequests)
    .values(Array.from({ length: 101 }, () => requestRow(agent, crypto.randomUUID())))
    .returning({ id: agentRequests.id });
  await f.db.insert(notificationPreferences).values({ userId: "alice", pausedUntil: dueAt });
  const alerts = await agentWorkAlerts(f.db, "alice");
  expect(new Set(alerts.map((row) => row.key.split(":")[0]))).toEqual(
    new Set(["request", "turn", "item", "agent", "routine", "collaboration"]),
  );
  const oldRevision = `collaboration:${listed[0]!.id}:2`;
  expect(alerts.map((row) => row.key)).toContain(`collaboration:${listed[0]!.id}:3`);
  const candidates = new Map(
    alerts.map(({ key, organizationId }) => [key, { key, organizationId, userId: "alice" }]),
  );
  for (const { id } of requests)
    candidates.set(`request:${id}`, {
      key: `request:${id}`,
      organizationId: f.orgA,
      userId: "alice",
    });
  candidates.set(oldRevision, { key: oldRevision, organizationId: f.orgA, userId: "alice" });
  await f.db.insert(agentPushes).values([...candidates.values()]);
  expect(await deleteSettledAgentPushes(f.db)).toBe(candidates.size - alerts.length);
  expect(
    (await f.db.select({ key: agentPushes.key }).from(agentPushes))
      .map((row) => row.key)
      .toSorted(),
  ).toEqual(alerts.map((row) => row.key).toSorted());
});

test("waiting rows in the first batch do not starve later settled rows", async () => {
  const agent = await ownedAgent(f);
  const requests = await f.db
    .insert(agentRequests)
    .values(Array.from({ length: 100 }, () => requestRow(agent, crypto.randomUUID())))
    .returning({ id: agentRequests.id });
  await f.db.insert(agentPushes).values(
    requests.map(({ id }, index) => ({
      id: `00000000-0000-0000-0000-${index.toString(16).padStart(12, "0")}`,
      organizationId: f.orgA,
      userId: "alice",
      key: `request:${id}`,
    })),
  );
  await f.db.insert(agentPushes).values({
    id: "ffffffff-ffff-ffff-ffff-ffffffffffff",
    organizationId: f.orgA,
    userId: "alice",
    key: "request:settled-after-waiting",
  });
  expect(await deleteSettledAgentPushes(f.db)).toBe(1);
  expect(
    (await f.db.select({ key: agentPushes.key }).from(agentPushes))
      .map((row) => row.key)
      .toSorted(),
  ).toEqual(requests.map(({ id }) => `request:${id}`).toSorted());
});

test("cleanup keeps a held execution limit until it no longer needs the owner", async () => {
  const x = await hostFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "Cleanup limits",
    emails: ["bob@example.com"],
  });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Plan it`);
  const [claimed] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  await x.run((tx) => finishHeldTurn(tx, x.identity, claimed!.turn.id, finishInput("replied")));
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, starts: 1 } })
    .where(eq(userAgents.id, x.agent.agentId));
  await x.bob.sendMessage(channel.id, "Continue the draft", root.id);
  const decision = await claimThreadReply(f.db);
  await decision!.complete(0, new Date(), undefined, true);
  const alerts = await agentWorkAlerts(f.db, "alice");
  const limits = alerts.filter((row) => row.key.startsWith("limit:"));
  expect(limits).toHaveLength(1);
  const key = limits[0]!.key;
  await f.db.insert(agentPushes).values([
    { organizationId: f.orgA, userId: "alice", key },
    { organizationId: f.orgA, userId: "alice", key: "limit:resolved" },
  ]);
  expect(await deleteSettledAgentPushes(f.db)).toBe(1);
  expect(await f.db.select({ key: agentPushes.key }).from(agentPushes)).toEqual([{ key }]);
  await f.db
    .update(userAgents)
    .set({ executionLimits: { ...defaultExecutionLimits, starts: null } })
    .where(eq(userAgents.id, x.agent.agentId));
  expect(await deleteSettledAgentPushes(f.db)).toBe(1);
  expect(await f.db.select({ key: agentPushes.key }).from(agentPushes)).toEqual([]);
});
