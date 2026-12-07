import { session } from "../../../core/authentication/schema";
import { pruneRecords } from "../../../maintenance";
import { createRepositories } from "../../../repositories";
import { agentRequests } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { requestRow } from "../../../testing/agent-work/attention";
import { threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { accountAttention } from "../../attention/summary";
import {
  notificationPreferences,
  notificationWorkspacePreferences,
} from "../preferences/preferences.schema";
import { queueAgentPushes } from "./agent-pushes";
import { claimPushes, finishPush, loadPushDelivery, pushAttemptLimit } from "./push";
import { agentPushes } from "./push.schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const webURL = "https://app.example.com/";
const keys = { p256dh: "BPublicKey", auth: "secret" };
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const later = () => new Date(Date.now() + 60 * 60_000);

async function subscribe(userId: string, expiresIn = 60 * 60_000) {
  await f.verifyEmails();
  const id = `${userId}-session-${crypto.randomUUID()}`;
  await f.db.insert(session).values({
    id,
    userId,
    token: `${id}-token`,
    expiresAt: new Date(Date.now() + expiresIn),
  });
  const { push } = await createRepositories(f.db).forOwnerSession({ userId });
  await push.save(id, { endpoint: endpoint(id), keys });
  return endpoint(id);
}

/** Alice's agent, which asks her questions in its DM. */
async function aliceAgent() {
  const x = await agentWorkFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Please help");
  return async (question = "Which week?") => {
    const reply = await x.call(
      "reply",
      { requestId: crypto.randomUUID(), body: question, ask: { question } },
      threadTurn(x.dm.id, root.id),
    );
    const answer = async () =>
      (await ownerAgentWork(f.db, x.owner)).respondToRequest(reply.questionId!, {
        type: "questions",
        answers: { answer: ["Next week"] },
      });
    return { key: `request:${reply.questionId!}`, answer };
  };
}
const askAlice = async () => (await aliceAgent())();

const queued = () =>
  f.db
    .select({
      userId: agentPushes.userId,
      organizationId: agentPushes.organizationId,
      key: agentPushes.key,
    })
    .from(agentPushes);
const pushOf = async (key: string) =>
  (await f.db.select().from(agentPushes).where(eq(agentPushes.key, key)))[0]!;
const claimAgentPushes = async () =>
  (await claimPushes(f.db)).filter((claimed) => claimed.kind === "agent");

test("a new question queues one push for its subscribed owner, and only once", async () => {
  await subscribe("alice");
  const { key } = await askAlice();
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(1);
  expect(await queued()).toEqual([{ userId: "alice", organizationId: f.orgA, key }]);
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);
  expect(await queued()).toHaveLength(1);
});

test("an owner without a live push subscription queues nothing and reads no agent work", async () => {
  await askAlice();
  const recorded = recordQueries();
  expect(await queueAgentPushes(recorded.db, ["alice"])).toBe(0);
  expect(recorded.queries).toHaveLength(1);
  await subscribe("alice", -60_000);
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);
  expect(await queued()).toEqual([]);
});

test("an owner with only the native app receives agent pushes with their badge", async () => {
  await f.verifyEmails();
  const id = `alice-phone-${crypto.randomUUID()}`;
  await f.db.insert(session).values({
    id,
    userId: "alice",
    token: `${id}-token`,
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });
  const { push } = await createRepositories(f.db).forOwnerSession({ userId: "alice" });
  const phone = {
    provider: "expo",
    token: "ExponentPushToken[alice]",
    platform: "android",
  } as const;
  await push.saveDevice(id, phone);
  const { key } = await askAlice();
  expect(await queueAgentPushes(f.db, ["alice"], { web: true, native: false })).toBe(0);
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(1);
  const [claimed] = await claimAgentPushes();
  const delivery = await loadPushDelivery(f.db, claimed!, webURL);
  expect(delivery).toMatchObject({
    payload: { tag: key },
    targets: [{ kind: "native", ...phone }],
  });
  expect(delivery!.badge).toBe((await accountAttention(f.db, "alice")).count);
  expect(delivery!.badge).toBeGreaterThan(0);
});

test("muted workspaces, paused accounts and items older than a push queue nothing", async () => {
  await subscribe("alice");
  const { key } = await askAlice();
  await f.db
    .insert(notificationWorkspacePreferences)
    .values({ organizationId: f.orgA, userId: "alice", mutedUntil: later() });
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);
  await f.db.delete(notificationWorkspacePreferences);
  await f.db.insert(notificationPreferences).values({ userId: "alice", pausedUntil: later() });
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);
  await f.db.delete(notificationPreferences);
  await f.db
    .update(agentRequests)
    .set({ createdAt: sql`now() - interval '16 minutes'` })
    .where(eq(agentRequests.id, key.slice("request:".length)));
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);
  expect(await queued()).toEqual([]);
});

test("another person's agent work never queues for this user", async () => {
  const bobAgent = await ownedAgent(f, "bob", "Bob's");
  const [bobRequest] = await f.db
    .insert(agentRequests)
    .values(requestRow(bobAgent, "bob"))
    .returning({ id: agentRequests.id });
  await subscribe("alice");
  await subscribe("bob");
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);
  expect(await queueAgentPushes(f.db, ["bob"])).toBe(1);
  expect(await queued()).toEqual([
    { userId: "bob", organizationId: f.orgA, key: `request:${bobRequest!.id}` },
  ]);
});

test("a queued agent push is sent as the Needs you list shows it, per preview setting", async () => {
  const live = await subscribe("alice");
  await subscribe("alice", -60_000);
  const { key } = await askAlice();
  await queueAgentPushes(f.db, ["alice"]);
  const [claimed, ...rest] = await claimAgentPushes();
  expect(rest).toEqual([]);
  expect(claimed).toMatchObject({
    kind: "agent",
    attempt: 1,
    organizationId: f.orgA,
    userId: "alice",
    key,
  });
  const delivery = async (preview: "hidden" | "sender" | "full") => {
    await f.db
      .insert(notificationPreferences)
      .values({ userId: "alice", preview })
      .onConflictDoUpdate({ target: notificationPreferences.userId, set: { preview } });
    return loadPushDelivery(f.db, claimed!, webURL);
  };
  const opens = { url: `${webURL}notifications?workspaceId=${f.orgA}`, tag: key };
  expect(await delivery("hidden")).toEqual({
    payload: { title: "An agent has a question", body: "Open Substrate to see it.", ...opens },
    urgency: "high",
    targets: [{ kind: "web", endpoint: live, ...keys }],
    badge: null,
  });
  expect((await delivery("sender"))!.payload).toEqual({
    title: "Research has a question",
    body: "Open Substrate to see it.",
    ...opens,
  });
  expect((await delivery("full"))!.payload).toEqual({
    title: "Research has a question",
    body: "Which week?",
    ...opens,
  });
});

test("an agent push sends nothing once its item is answered or its workspace is muted", async () => {
  await subscribe("alice");
  const ask = await aliceAgent();
  const answered = await ask("Which week?");
  const muted = await ask("Which day?");
  await queueAgentPushes(f.db, ["alice"]);
  const claimed = await claimAgentPushes();
  const claimOf = (key: string) => claimed.find((push) => push.key === key)!;
  await answered.answer();
  expect(await loadPushDelivery(f.db, claimOf(answered.key), webURL)).toBeNull();
  await finishPush(f.db, claimOf(answered.key), false);
  expect((await pushOf(answered.key)).pushDueAt).toBeNull();

  expect(await loadPushDelivery(f.db, claimOf(muted.key), webURL)).not.toBeNull();
  await f.db
    .insert(notificationWorkspacePreferences)
    .values({ organizationId: f.orgA, userId: "alice", mutedUntil: later() });
  expect(await loadPushDelivery(f.db, claimOf(muted.key), webURL)).toBeNull();
});

test("agent pushes retry, expire and stop at the attempt limit as message pushes do", async () => {
  await subscribe("alice");
  await askAlice();
  await queueAgentPushes(f.db, ["alice"]);
  const [first] = await claimAgentPushes();
  await finishPush(f.db, first!, true);
  const [retrying] = await f.db.select().from(agentPushes);
  expect(retrying!.pushDueAt!.getTime()).toBeGreaterThan(Date.now());

  await f.db.update(agentPushes).set({ pushDueAt: sql`now()` });
  const [second] = await claimAgentPushes();
  expect(second!.attempt).toBe(2);
  await finishPush(f.db, first!, false);
  expect((await f.db.select().from(agentPushes))[0]!.pushDueAt).not.toBeNull();
  await f.db.update(agentPushes).set({ pushAttempts: pushAttemptLimit });
  await finishPush(f.db, { ...second!, attempt: pushAttemptLimit }, true);
  expect((await f.db.select().from(agentPushes))[0]!.pushDueAt).toBeNull();

  await f.db.update(agentPushes).set({
    pushAttempts: 0,
    pushDueAt: sql`now()`,
    createdAt: sql`now() - interval '16 minutes'`,
  });
  expect(await claimAgentPushes()).toEqual([]);
  expect((await f.db.select().from(agentPushes))[0]!.pushDueAt).toBeNull();
});

test("a delivered agent push is kept while its item waits and removed once it is resolved", async () => {
  await subscribe("alice");
  const ask = await aliceAgent();
  const waiting = await ask("Which week?");
  const resolved = await ask("Which day?");
  await queueAgentPushes(f.db, ["alice"]);
  for (const claimed of await claimAgentPushes()) await finishPush(f.db, claimed, false);
  // A push that still waits to be sent is not removed, even when its item no longer waits.
  await f.db
    .update(agentPushes)
    .set({ pushDueAt: sql`now() + interval '1 minute'` })
    .where(eq(agentPushes.key, resolved.key));
  await resolved.answer();
  expect((await pruneRecords(f.db)).settledAgentPushes).toBe(0);
  // The waiting item keeps its row, so it is not pushed again.
  expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);

  await f.db.update(agentPushes).set({ pushDueAt: null });
  expect((await pruneRecords(f.db)).settledAgentPushes).toBe(1);
  expect(await queued()).toEqual([{ userId: "alice", organizationId: f.orgA, key: waiting.key }]);
});
