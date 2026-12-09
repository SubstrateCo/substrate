import type { RealtimeHint } from "@substrate/contracts/realtime";

import type { Committed } from "../../core/effects";
import { realtimeOutbox } from "../../core/outbox/schema";
import { AccessDeniedError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { finishMeetingCleanup, sweepMeetingState } from "./repository";
import { meetingRings } from "./rings/rings.schema";
import { meetingEndpoints, meetingTracks } from "./schema";
import { withCompetingMeetingHeartbeat } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function started() {
  await f.verifyEmails();
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  const channel = await alice.messaging.createConversation({
    kind: "channel",
    name: "Realtime meeting",
    private: true,
    emails: ["bob@example.com"],
  });
  const conversationId = channel.result.id;
  await alice.meetings.enable(conversationId);
  const joined = await alice.meetings.join(conversationId);
  // Ring tests here ring by hand; `conversation-calls.test.ts` covers the rings a call start sends.
  await f.db.delete(meetingRings).where(eq(meetingRings.callId, joined.result.snapshot.call!.id));
  const a = {
    sources: { microphone: false, camera: false, screen: false },
    organizationId: f.orgA,
    conversationId,
    callId: joined.result.snapshot.call!.id,
    participantId: joined.result.participantId,
  };
  return { alice, bob, joined, a };
}

/** Only the server hears it: whether the person is in a call may have changed. */
const presenceHint = (userId: string): RealtimeHint => ({
  audience: ["user", userId],
  domain: "presence-calls",
});
const conversationHint = (conversationId: string): RealtimeHint => ({
  audience: ["conversation", conversationId],
  domain: "meetings",
});
/** A change that only the call's participants see. */
const callHint = (conversationId: string): RealtimeHint => ({
  ...conversationHint(conversationId),
  domain: "meetings",
  scope: "call",
});

async function durable(committed: Committed<unknown>) {
  expect(committed.outbox).toBeDefined();
  const [stored] = await f.db
    .select()
    .from(realtimeOutbox)
    .where(eq(realtimeOutbox.id, committed.outbox!.id));
  expect(stored?.changes.map(({ id: _id, ...hint }) => hint)).toEqual(committed.hints);
}

test("starting and ending a call hint the conversation; joining and leaving hint the call", async () => {
  const { alice, bob, joined, a } = await started();
  const messageHint: RealtimeHint = {
    audience: ["conversation", a.conversationId],
    domain: "messaging",
    messageId: joined.result.snapshot.call!.threadId,
    threadId: null,
  };
  const inCall = [callHint(a.conversationId), messageHint];
  const expected = [conversationHint(a.conversationId), messageHint];
  // The start also rings Bob, which hints both actors.
  expect(joined.hints).toHaveLength(5);
  expect(joined.hints).toEqual(
    expect.arrayContaining([
      conversationHint(a.conversationId),
      { ...messageHint, scope: "messages" },
      { audience: ["actor", f.orgA, f.alice], domain: "meetings" },
      { audience: ["actor", f.orgA, f.bob], domain: "meetings" },
      presenceHint("alice"),
    ]),
  );
  await durable(joined);
  const second = await bob.meetings.join(a.conversationId);
  expect(second.hints).toEqual([presenceHint("bob"), ...inCall]);
  const left = await bob.meetings.leave({ ...a, participantId: second.result.participantId });
  expect(left.hints).toEqual([...inCall, presenceHint("bob")]);
  await durable(left);
  const ended = await alice.meetings.end(a);
  expect(ended.result.call).toBeNull();
  expect(ended.hints).toEqual([...expected, presenceHint("alice")]);
  await durable(ended);
});

test("the last person to leave ends the call with a hint every view reads", async () => {
  const { alice, a } = await started();
  const left = await alice.meetings.leave(a);
  expect(left.result.call).toBeNull();
  expect(left.hints).toContainEqual(conversationHint(a.conversationId));
});

test("heartbeats hint only for changed receive flags or demand, not renewal, order or duplicates", async () => {
  const { bob, a } = await started();
  const second = await bob.meetings.join(a.conversationId);
  const heartbeat = {
    ...a,
    participantId: second.result.participantId,
    receiveAudio: false,
    receiveVideo: false,
    receiveScreen: false,
    demands: [],
  };
  const before = await f.db.select().from(realtimeOutbox);
  const unchanged = await bob.meetings.heartbeat(heartbeat);
  expect(unchanged.hints).toEqual([]);
  expect(unchanged.outbox).toBeUndefined();
  expect(await f.db.select().from(realtimeOutbox)).toHaveLength(before.length);
  const flags = await bob.meetings.heartbeat({ ...heartbeat, receiveAudio: true });
  expect(flags.hints).toEqual([callHint(a.conversationId)]);
  await durable(flags);
  const demand = { participantId: a.participantId, kind: "audio" as const };
  const ready = { ...heartbeat, receiveAudio: true, demands: [demand] };
  const changed = await bob.meetings.heartbeat(ready);
  expect(changed.hints).toEqual([callHint(a.conversationId)]);
  await durable(changed);
  expect((await bob.meetings.heartbeat({ ...ready, demands: [demand, demand] })).hints).toEqual([]);
  expect((await bob.meetings.heartbeat({ ...ready, demands: [] })).hints).toEqual([
    callHint(a.conversationId),
  ]);
});

test("source status is revisioned and hinted independently of publications and receiver demand", async () => {
  const { alice, bob, a } = await started();
  const joined = await bob.meetings.join(a.conversationId);
  const heartbeat = {
    ...a,
    receiveAudio: false,
    receiveVideo: false,
    receiveScreen: false,
    demands: [],
    sources: { microphone: true, camera: true, screen: false },
  };
  const enabled = await alice.meetings.heartbeat(heartbeat);
  expect(
    enabled.result.call?.participants.find((item) => item.id === a.participantId)?.sources,
  ).toEqual(heartbeat.sources);
  expect(enabled.hints).toEqual([callHint(a.conversationId)]);
  const muted = await alice.meetings.heartbeat({
    ...heartbeat,
    sources: { microphone: false, camera: false, screen: false },
  });
  expect(muted.result.call!.revision!).toBeGreaterThan(enabled.result.call!.revision!);
  expect(muted.result.call?.tracks).toEqual(enabled.result.call?.tracks);
  expect(muted.hints).toEqual([callHint(a.conversationId)]);
  expect(
    (
      await alice.meetings.heartbeat({
        ...heartbeat,
        sources: { microphone: false, camera: false, screen: false },
      })
    ).hints,
  ).toEqual([]);
  expect(await rejection(bob.meetings.heartbeat(heartbeat))).toBeInstanceOf(AccessDeniedError);
  const other = await bob.meetings.snapshot(a.conversationId);
  expect(other.call?.participants.find((item) => item.id === a.participantId)?.sources).toEqual({
    microphone: false,
    camera: false,
    screen: false,
  });
  expect(other.call?.participants.some((item) => item.id === joined.result.participantId)).toBe(
    true,
  );
});

for (const closure of ["close", "fail", "session-gone"] as const) {
  test(`publication activation and ${closure} hint; pending allocations and subscription changes do not`, async () => {
    const { alice, bob, a } = await started();
    const second = await bob.meetings.join(a.conversationId);
    const b = { ...a, participantId: second.result.participantId };
    await bob.meetings.heartbeat({
      ...b,
      receiveAudio: true,
      receiveVideo: false,
      receiveScreen: false,
      demands: [{ participantId: a.participantId, kind: "audio" }],
    });
    const send = (await alice.meetings.reserve(a, "connect", undefined, "send")).result;
    const sender = { ...a, connectionId: send.connection.id };
    await alice.meetings.finish(sender, send.operationId, [], false);
    const receive = (await bob.meetings.reserve(b, "connect", undefined, "receive")).result;
    const receiver = { ...b, connectionId: receive.connection.id };
    await bob.meetings.finish(receiver, receive.operationId, [], false, "receive");
    const pending = await alice.meetings.reserve(sender, "publish", {
      ...sender,
      sessionDescription: { type: "offer", sdp: "test" },
      tracks: [{ kind: "audio", mid: "0" }],
    });
    expect(pending.hints).toEqual([]);
    const trackId = pending.result.allocations[0]!.id;
    const active = await alice.meetings.finish(
      sender,
      pending.result.operationId,
      [{ id: trackId, mid: "0" }],
      false,
    );
    expect(active.hints).toEqual([callHint(a.conversationId)]);
    await durable(active);
    const subscription = await bob.meetings.reserve(receiver, "subscribe", {
      ...receiver,
      trackIds: [trackId],
    });
    expect(subscription.hints).toEqual([]);
    const subscriptionId = subscription.result.allocations[0]!.id;
    const subscribed = await bob.meetings.finish(
      receiver,
      subscription.result.operationId,
      [{ id: subscriptionId, mid: "1" }],
      false,
      "receive",
    );
    expect(subscribed.hints).toEqual([]);
    if (closure === "close") {
      const unsubscribed = await bob.meetings.close({
        ...receiver,
        direction: "receive",
        trackIds: [subscriptionId],
      });
      expect(unsubscribed.hints).toEqual([]);
    }
    const failure =
      closure === "fail"
        ? await alice.meetings.reserve(sender, "connect", undefined, "send")
        : undefined;
    async function closePublication() {
      if (closure === "session-gone")
        return finishMeetingCleanup(f.db, sender.connectionId, [], true);
      if (failure) return alice.meetings.fail(sender.connectionId, failure.result.operationId);
      return alice.meetings.close({ ...sender, direction: "send", trackIds: [trackId] });
    }
    const closed =
      closure === "close"
        ? await closePublication()
        : await withCompetingMeetingHeartbeat(
            f.db,
            { userId: "alice", organizationId: f.orgA },
            {
              ...a,
              receiveAudio: false,
              receiveVideo: false,
              receiveScreen: false,
              demands: [],
            },
            closePublication,
          );
    expect(closed.hints).toEqual([callHint(a.conversationId)]);
    await durable(closed);
    const [subscriptionTrack] = await f.db
      .select()
      .from(meetingTracks)
      .where(eq(meetingTracks.id, subscriptionId));
    expect(subscriptionTrack?.state).toBe("closing");
    expect((await alice.meetings.snapshot(a.conversationId)).call?.tracks).toEqual([]);
  });
}

test("the sweep hints when an expired endpoint is retired", async () => {
  const { bob, a } = await started();
  const second = await bob.meetings.join(a.conversationId);
  await f.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(0) })
    .where(eq(meetingEndpoints.id, second.result.participantId));
  const swept = await Array.fromAsync(sweepMeetingState(f.db));
  expect(swept.flatMap((committed) => committed.hints)).toEqual([
    callHint(a.conversationId),
    {
      audience: ["conversation", a.conversationId],
      domain: "messaging",
      messageId: second.result.snapshot.call!.threadId,
      threadId: null,
    },
    presenceHint("bob"),
  ]);
  await durable(swept[0]!);
  expect(
    (await bob.meetings.snapshot(a.conversationId)).call?.participants.map((p) => p.id),
  ).not.toContain(second.result.participantId);
});

for (const action of ["respond", "cancel", "expire", "leave"] as const) {
  test(`ring create and ${action} hint both actors, once per actual change`, async () => {
    const { alice, bob, a } = await started();
    const expected: RealtimeHint[] = [
      { audience: ["actor", f.orgA, f.bob], domain: "meetings" },
      { audience: ["actor", f.orgA, f.alice], domain: "meetings" },
    ];
    const input = { ...a, targetActorId: f.bob, requestId: crypto.randomUUID() };
    const created = await alice.meetingRings.create(input);
    expect(created.hints).toEqual(expected);
    await durable(created);
    expect((await alice.meetingRings.create(input)).hints).toEqual([]);
    const ringId = created.result.id;
    if (action === "expire") {
      await f.db
        .update(meetingRings)
        .set({ expiresAt: new Date(0) })
        .where(eq(meetingRings.id, ringId));
      const expired = await Array.fromAsync(sweepMeetingState(f.db));
      expect(expired.flatMap((committed) => committed.hints)).toEqual(expected);
      await durable(expired.find((committed) => committed.hints.length)!);
      expect((await bob.meetingRings.inbox()).result.rings).toEqual([]);
    } else if (action === "leave") {
      const left = await alice.meetings.leave(a);
      expect(left.hints).toEqual(expect.arrayContaining(expected));
      await durable(left);
    } else {
      const resolved =
        action === "respond"
          ? await bob.meetingRings.respond({ organizationId: f.orgA, ringId, response: "declined" })
          : await alice.meetingRings.cancel({ ringId });
      expect(resolved.hints).toEqual(expected);
      await durable(resolved);
      const repeated =
        action === "respond"
          ? await bob.meetingRings.respond({ organizationId: f.orgA, ringId, response: "declined" })
          : await alice.meetingRings.cancel({ ringId });
      expect(repeated.hints).toEqual([]);
    }
  });
}

for (const read of ["inbox", "list"] as const) {
  test(`ring ${read} commits expiry and records both actor hints`, async () => {
    const { alice, bob, a } = await started();
    const created = await alice.meetingRings.create({
      ...a,
      targetActorId: f.bob,
      requestId: crypto.randomUUID(),
    });
    await f.db
      .update(meetingRings)
      .set({ expiresAt: new Date(0) })
      .where(eq(meetingRings.id, created.result.id));
    const expired =
      read === "inbox" ? await bob.meetingRings.inbox() : await alice.meetingRings.list(a);
    expect(expired.hints).toEqual(created.hints);
    await durable(expired);
    const [stored] = await f.db
      .select()
      .from(meetingRings)
      .where(eq(meetingRings.id, created.result.id));
    expect(stored?.state).toBe("expired");
    expect(expired.result.rings.some((ring) => ring.state === "pending")).toBe(false);
  });
}
