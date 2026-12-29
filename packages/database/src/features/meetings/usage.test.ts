import { createMeetingUsageStore } from "../../../../../.railway/functions/meeting-usage";
import { organizationConnections } from "../../core/connections/schema";
import { setupDatabase } from "../../testing/database/database";
import { testDatabaseURL } from "../../testing/database/environment";
import { createMeetingRepository, finishMeetingCleanup } from "./repository";
import { deleteEndedCallState } from "./retention";
import { meetingCalls, meetingConnections, meetingEndpoints } from "./schema";
import { meetingUsageSessions, meetingUsageSources } from "./usage.schema";
import { SQL } from "bun";
import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { rejects } from "node:assert/strict";

const f = setupDatabase();
const sql = new SQL(testDatabaseURL(), { max: 2 });
const store = createMeetingUsageStore(sql);
afterAll(() => sql.close());
const source = { accountId: "account", appId: "app", turnKeyId: "key" };
const now = new Date("2026-12-09T00:00:00Z");
const start = new Date("2026-12-07T00:00:00Z");
const end = new Date("2026-12-08T00:00:00Z");

test("cross-org attribution survives provider release and deletion of temporary meeting state", async () => {
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Shared usage",
    private: true,
    emails: ["outside@example.com"],
  });
  await f.db.update(organizationConnections).set({ approval: "active" });
  const repository = createMeetingRepository(f.db, { userId: "outsider", organizationId: f.orgB });
  const joined = await repository.join(channel.id);
  const input = {
    organizationId: f.orgB,
    conversationId: channel.id,
    callId: joined.snapshot.call!.id,
    participantId: joined.participantId,
  };
  const reserved = await repository.reserve(input, "connect", undefined, "receive");
  await repository.attachSession(
    reserved.connection.id,
    reserved.operationId,
    "external-session",
    source.appId,
  );
  expect(await f.db.select().from(meetingUsageSessions)).toMatchObject([
    {
      sessionId: "external-session",
      organizationId: f.orgB,
      appId: source.appId,
    },
  ]);
  await finishMeetingCleanup(f.db, reserved.connection.id, [], true);
  expect((await f.db.select().from(meetingConnections))[0]?.providerSessionId).toBeNull();
  expect((await f.db.select().from(meetingUsageSessions))[0]?.endedAt).toBeInstanceOf(Date);
  const old = new Date(Date.now() - 3 * 86_400_000);
  await f.db.update(meetingCalls).set({ endedAt: old }).where(eq(meetingCalls.id, input.callId));
  await f.db
    .update(meetingEndpoints)
    .set({ endedAt: old })
    .where(eq(meetingEndpoints.id, input.participantId));
  expect(await deleteEndedCallState(f.db, new Date(Date.now() - 86_400_000), 10)).toBe(1);
  expect(await f.db.select().from(meetingEndpoints)).toHaveLength(0);
  expect(await f.db.select().from(meetingUsageSessions)).toMatchObject([
    {
      sessionId: "external-session",
      organizationId: f.orgB,
    },
  ]);
});

async function mappings() {
  await f.db.insert(meetingUsageSessions).values([
    {
      sessionId: "old",
      appId: "app",
      organizationId: f.orgA,
      createdAt: start,
      endedAt: new Date("2026-12-07T23:59:00Z"),
    },
    { sessionId: "live", appId: "app", organizationId: f.orgB, createdAt: start },
    {
      sessionId: "later",
      appId: "app",
      organizationId: f.orgA,
      createdAt: start,
      endedAt: new Date("2026-12-08T01:00:00Z"),
    },
    {
      sessionId: "other-app",
      appId: "other",
      organizationId: f.orgA,
      createdAt: start,
      endedAt: start,
    },
  ]);
}

test("only the successful leased day's ended mappings are deleted; live and later sessions remain", async () => {
  await mappings();
  const claim = await store.claim(source, "2026-12-07", now);
  expect(claim).toBeDefined();
  const context = await store.context("app", start, end);
  expect(context.sessions.map((s) => s.sessionId).sort()).toEqual(["later", "live", "old"]);
  await store.finish(claim!, now);
  expect((await f.db.select().from(meetingUsageSessions)).map((s) => s.sessionId).sort()).toEqual([
    "later",
    "live",
    "other-app",
  ]);
  expect((await f.db.select().from(meetingUsageSources))[0]?.nextDay).toBe("2026-12-08");
  expect(await store.claim(source, "2026-12-07", now)).toBeUndefined();
  expect((await f.db.select().from(meetingUsageSources))[0]).toMatchObject({
    nextDay: "2026-12-08",
    leaseId: null,
    leaseUntil: null,
  });
});

test("a failed report keeps its cursor and all mappings for retry across restarts", async () => {
  await mappings();
  const claim = (await store.claim(source, "2026-12-07", now))!;
  await store.release(claim);
  const retry = (await store.claim(source, "2026-12-07", now))!;
  expect(retry.day).toBe(claim.day);
  expect(retry.leaseId).not.toBe(claim.leaseId);
  expect(await f.db.select().from(meetingUsageSessions)).toHaveLength(4);
  await rejects(store.finish(claim, now), /lease expired/);
  await rejects(store.renew(claim, now), /lease expired/);
  await store.renew(retry, new Date(now.getTime() + 10 * 60_000));
  expect(
    await store.claim(source, "2026-12-07", new Date(now.getTime() + 16 * 60_000)),
  ).toBeUndefined();
  expect(await f.db.select().from(meetingUsageSessions)).toHaveLength(4);
});

test("competing servers cannot claim the same day and an expired claim cannot prune attribution", async () => {
  await mappings();
  const claims = await Promise.all([
    store.claim(source, "2026-12-07", now),
    store.claim(source, "2026-12-07", now),
  ]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  await rejects(
    store.finish(claims.find(Boolean)!, new Date(now.getTime() + 16 * 60_000)),
    /lease expired/,
  );
  expect(await f.db.select().from(meetingUsageSessions)).toHaveLength(4);
});

test("different TURN configurations cannot independently collect the same SFU app", async () => {
  await mappings();
  const rotated = { ...source, turnKeyId: "rotated" };
  const attempts = await Promise.allSettled([
    store.claim(source, "2026-12-07", now),
    store.claim(rotated, "2026-12-07", now),
  ]);
  const claims = attempts.flatMap((a) => (a.status === "fulfilled" && a.value ? [a.value] : []));
  expect(claims).toHaveLength(1);
  const owner = claims[0]!;
  await store.release(owner);
  await rejects(
    store.claim(owner.turnKeyId === source.turnKeyId ? rotated : source, "2026-12-07", now),
    /source conflict/,
  );
  expect(await f.db.select().from(meetingUsageSources)).toHaveLength(1);
  expect(await f.db.select().from(meetingUsageSessions)).toHaveLength(4);
});
