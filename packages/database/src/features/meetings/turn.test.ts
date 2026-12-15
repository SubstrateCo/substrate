import { AccessDeniedError, ConflictError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { finishMeetingTurnCleanup, meetingTurnCleanupWork } from "./repository";
import { meetingEndpoints } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
async function fixture() {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Relay",
    private: true,
    emails: ["bob@example.com"],
  });
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  await alice.meetings.enable(channel.id);
  const joined = await alice.meetings.join(channel.id, "old-username");
  await bob.meetings.join(channel.id);
  const input = {
    organizationId: f.orgA,
    conversationId: channel.id,
    callId: joined.result.snapshot.call!.id,
    participantId: joined.result.participantId,
  };
  return { alice, bob, joined, input };
}

test("relay rotation is owned, live, compare-and-set and has no realtime hints", async () => {
  const { alice, bob, input, joined } = await fixture();
  expect(JSON.stringify(joined.result.snapshot)).not.toContain("old-username");
  expect(await rejection(bob.meetings.ice(input))).toBeInstanceOf(AccessDeniedError);
  expect((await alice.meetings.ice(input)).result).toEqual({ turnUsername: "old-username" });
  const stored = await alice.meetings.storeIce(input, "old-username", "new-username");
  expect(stored.hints).toEqual([]);
  expect(stored.outbox).toBeUndefined();
  expect(
    await rejection(alice.meetings.storeIce(input, "old-username", "stale-username")),
  ).toBeInstanceOf(ConflictError);
  expect((await alice.meetings.ice(input)).result.turnUsername).toBe("new-username");
  await alice.meetings.leave(input);
  expect(await rejection(alice.meetings.ice(input))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(alice.meetings.storeIce(input, "new-username", "late-username")),
  ).toBeInstanceOf(AccessDeniedError);
});

test("relay cleanup selects only ended credentials in scope and clears only the revoked value", async () => {
  const { alice, input } = await fixture();
  expect(await meetingTurnCleanupWork(f.db)).toEqual([]);
  await alice.meetings.leave(input);
  expect(await meetingTurnCleanupWork(f.db, { endpointId: crypto.randomUUID() })).toEqual([]);
  expect(await meetingTurnCleanupWork(f.db, { callId: crypto.randomUUID() })).toEqual([]);
  expect(await meetingTurnCleanupWork(f.db, { callId: input.callId }, 1)).toEqual([
    { endpointId: input.participantId, username: "old-username" },
  ]);
  const stale = await finishMeetingTurnCleanup(f.db, input.participantId, "stale-username");
  expect(stale.hints).toEqual([]);
  expect((await meetingTurnCleanupWork(f.db)).length).toBe(1);
  const cleared = await finishMeetingTurnCleanup(f.db, input.participantId, "old-username");
  expect(cleared.hints).toEqual([]);
  expect(cleared.outbox).toBeUndefined();
  const [endpoint] = await f.db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.id, input.participantId));
  expect(endpoint).toMatchObject({ turnUsername: null });
  expect(await meetingTurnCleanupWork(f.db)).toEqual([]);
});
