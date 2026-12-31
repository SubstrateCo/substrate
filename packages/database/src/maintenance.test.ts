import { session } from "./core/authentication/schema";
import { deleteExpiredSessions } from "./core/authentication/session-retention";
import { rootEntityValues } from "./core/entities/identity";
import { firstIdAt } from "./core/ids";
import { pruneRecords } from "./maintenance";
import {
  entities,
  idempotentRequests,
  notifications,
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthRefreshToken,
  pushSubscriptions,
} from "./schema";
import { agentWorkFixture, ownerAgentWork } from "./testing/agent-work/agent-work";
import { dmTurn } from "./testing/agent-work/turns";
import { setupDatabase } from "./testing/database/database";
import { backendOf, untilBlockedBy } from "./testing/locks";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000);
/** A UUIDv7 made `days` ago, as the row would have had then. */
const idFrom = (days: number) =>
  firstIdAt(daysAgo(days)).slice(0, 24) + crypto.randomUUID().slice(24);

test("read notifications after 90 days, unread ones after 180 days and notifications of deleted records are deleted", async () => {
  const [live, deleted] = [crypto.randomUUID(), crypto.randomUUID()];
  await f.db
    .insert(entities)
    .values([live, deleted].map((entityId) => rootEntityValues(f.orgA, "project", entityId)));
  const notification = (
    entityId: string,
    createdDays: number,
    readDays: number | null,
  ): typeof notifications.$inferInsert => ({
    id: idFrom(createdDays),
    organizationId: f.orgA,
    recipientActorEntityId: f.alice,
    kind: "assignment",
    eventKey: crypto.randomUUID(),
    entityId,
    groupKey: `entity:${entityId}`,
    createdAt: daysAgo(createdDays),
    readAt: readDays === null ? null : daysAgo(readDays),
  });
  const rows = await f.db
    .insert(notifications)
    .values([
      notification(live, 91, 80),
      notification(live, 89, 80),
      notification(live, 200, null),
      notification(live, 179, null),
      notification(deleted, 1, null),
    ])
    .returning({ id: notifications.id });
  await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, deleted));
  expect(await pruneRecords(f.db)).toMatchObject({
    readNotifications: 1,
    unreadNotifications: 1,
    deletedTargetNotifications: 1,
  });
  const kept = await f.db.select({ id: notifications.id }).from(notifications);
  expect(kept.map(({ id }) => id).sort()).toEqual([rows[1]!.id, rows[3]!.id].sort());
});

test("request ledger rows are deleted after 30 days unless their proposal still waits", async () => {
  const fixture = await agentWorkFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Work" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Old" });
  const proposalId = await fixture.propose(
    "delete_records",
    { requestId: crypto.randomUUID(), recordType: "task", recordIds: [task.entityId] },
    dmTurn(fixture.dm.id),
  );
  const row = (days: number, result: { approvalPending: string } | null = null) => ({
    organizationId: f.orgA,
    actorEntityId: fixture.agent.actorId,
    operation: "delete_records",
    requestId: crypto.randomUUID(),
    fingerprint: "input",
    result,
    createdAt: daysAgo(days),
  });
  const [, young, waiting] = await f.db
    .insert(idempotentRequests)
    .values([row(31), row(29), row(31, { approvalPending: proposalId })])
    .returning({ requestId: idempotentRequests.requestId });
  const left = async () =>
    (await f.db.select({ requestId: idempotentRequests.requestId }).from(idempotentRequests))
      .map(({ requestId }) => requestId)
      .toSorted();
  expect(await pruneRecords(f.db)).toMatchObject({ requests: 1 });
  expect(await left()).toEqual([young!.requestId, waiting!.requestId].toSorted());
  await (await ownerAgentWork(f.db, fixture.owner)).declineProposal(proposalId);
  expect(await pruneRecords(f.db)).toMatchObject({ requests: 1 });
  expect(await left()).toEqual([young!.requestId]);
});

test("read notification cleanup deletes in bounded batches and the next run continues", async () => {
  const entityId = crypto.randomUUID();
  await f.db.insert(entities).values(rootEntityValues(f.orgA, "project", entityId));
  await f.db.insert(notifications).values(
    Array.from({ length: 5 }, (): typeof notifications.$inferInsert => ({
      organizationId: f.orgA,
      recipientActorEntityId: f.alice,
      kind: "assignment",
      eventKey: crypto.randomUUID(),
      entityId,
      groupKey: `entity:${entityId}`,
      createdAt: daysAgo(91),
      readAt: daysAgo(80),
    })),
  );
  const options = { batchSize: 2, maxBatches: 2 };
  expect(await pruneRecords(f.db, options)).toMatchObject({ readNotifications: 4 });
  expect(await f.db.select().from(notifications)).toHaveLength(1);
  expect(await pruneRecords(f.db, options)).toMatchObject({ readNotifications: 1 });
  expect(await f.db.select().from(notifications)).toEqual([]);
});

test("sessions expired over a day ago go in bounded batches with their push subscriptions; others stay", async () => {
  const sessionRow = (id: string, expiresAt: Date) => ({
    id,
    userId: "alice",
    token: `token-${id}`,
    expiresAt,
  });
  // 25 long-expired sessions, one with a push subscription; a live one; one expired an hour ago.
  const expired = Array.from({ length: 25 }, (_, index) => `expired-${index}`);
  await f.db
    .insert(session)
    .values([
      ...expired.map((id) => sessionRow(id, daysAgo(3))),
      sessionRow("live", new Date(Date.now() + 60 * 60_000)),
      sessionRow("recent", new Date(Date.now() - 60 * 60_000)),
    ]);
  await f.db.insert(pushSubscriptions).values({
    userId: "alice",
    sessionId: "expired-0",
    endpoint: "https://push.example.test/expired",
    p256dh: "key",
    auth: "auth",
  });
  const first = await pruneRecords(f.db, { sessionBatchSize: 10, sessionMaxBatches: 2 });
  // Two full batches of 10, then the run stops until the next hour.
  expect(first.expiredSessions).toBe(20);
  const second = await pruneRecords(f.db, { sessionBatchSize: 10, sessionMaxBatches: 2 });
  expect(second.expiredSessions).toBe(5);
  expect((await f.db.select({ id: session.id }).from(session)).map(({ id }) => id).sort()).toEqual([
    "live",
    "recent",
  ]);
  expect(await f.db.select().from(pushSubscriptions)).toEqual([]);
});

test("OAuth tokens and assertions expired over a day ago are deleted with their access tokens; others stay", async () => {
  const clientId = "https://client.example.com/oauth/client.json";
  await f.db.insert(oauthClient).values({ id: "client", clientId, redirectUris: [] });
  const refresh = (id: string, expiresAt: Date) => ({
    id,
    token: `hash-${id}`,
    clientId,
    userId: "alice",
    scopes: ["mcp"],
    expiresAt,
  });
  const inAnHour = new Date(Date.now() + 60 * 60_000);
  const anHourAgo = new Date(Date.now() - 60 * 60_000);
  await f.db
    .insert(oauthRefreshToken)
    .values([refresh("old", daysAgo(3)), refresh("recent", anHourAgo), refresh("live", inAnHour)]);
  const access = (id: string, expiresAt: Date, refreshId: string | null) => ({
    id,
    token: `hash-${id}`,
    clientId,
    userId: "alice",
    scopes: ["mcp"],
    refreshId,
    expiresAt,
  });
  await f.db
    .insert(oauthAccessToken)
    .values([
      access("of-old-refresh", inAnHour, "old"),
      access("expired", daysAgo(2), null),
      access("current", inAnHour, "live"),
    ]);
  await f.db.insert(oauthClientAssertion).values([
    { id: "used", expiresAt: daysAgo(2) },
    { id: "pending", expiresAt: inAnHour },
  ]);

  expect(await pruneRecords(f.db)).toMatchObject({ expiredOAuthTokens: 3 });
  const ids = async (table: typeof oauthRefreshToken | typeof oauthAccessToken) =>
    (await f.db.select({ id: table.id }).from(table)).map(({ id }) => id).toSorted();
  expect(await ids(oauthRefreshToken)).toEqual(["live", "recent"]);
  expect(await ids(oauthAccessToken)).toEqual(["current"]);
  expect(await f.db.select({ id: oauthClientAssertion.id }).from(oauthClientAssertion)).toEqual([
    { id: "pending" },
  ]);
});

test("a session renewed while pruning waits survives with its push subscription", async () => {
  const expiredBefore = daysAgo(1);
  const renewedUntil = new Date(Date.now() + 24 * 60 * 60_000);
  const id = "renewed-during-pruning";
  await f.db.insert(session).values({
    id,
    userId: "alice",
    token: `token-${id}`,
    expiresAt: new Date(0),
  });
  const [subscription] = await f.db
    .insert(pushSubscriptions)
    .values({
      userId: "alice",
      sessionId: id,
      endpoint: "https://push.example.test/renewed",
      p256dh: "key",
      auth: "auth",
    })
    .returning();
  if (!subscription) throw new Error("Push subscription was not created");
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const renewing = f.db.transaction(async (tx) => {
    await tx.update(session).set({ expiresAt: renewedUntil }).where(eq(session.id, id));
    held.resolve(await backendOf(tx));
    await release.promise;
  });
  const holder = await held.promise;
  let settled = false;
  const pruning = deleteExpiredSessions(f.db, expiredBefore, 10).then((count) => {
    settled = true;
    return count;
  });
  try {
    await untilBlockedBy(holder, pruning);
    expect(settled).toBe(false);
  } finally {
    release.resolve();
    await renewing;
  }
  expect(await pruning).toBe(0);
  expect(await f.db.select({ id: session.id, expiresAt: session.expiresAt }).from(session)).toEqual(
    [{ id, expiresAt: renewedUntil }],
  );
  expect(await f.db.select().from(pushSubscriptions)).toEqual([subscription]);
});
