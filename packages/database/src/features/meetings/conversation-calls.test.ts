import type { MeetingConversationKind } from "@substrate/contracts/meetings";

import { user } from "../../core/authentication/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { agentWorkItems } from "../agent-work/queue/work-items.schema";
import { moveMessages } from "../messaging/messages/editing/message-moves";
import { messagingMessages } from "../messaging/schema";
import { messageMeetings } from "./messages";
import { createMeetingRepository, sweepMeetingState } from "./repository";
import { meetingRings } from "./rings/rings.schema";
import { meetingCalls, meetingConnections, meetingEndpoints, meetingTracks } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const fixture = setupDatabase();
const meetings = (userId = "alice") =>
  createMeetingRepository(fixture.db, { userId, organizationId: fixture.orgA });

async function conversation(kind: MeetingConversationKind = "channel") {
  await fixture.verifyEmails();
  return fixture.messaging("alice").createConversation({
    kind,
    name: kind === "dm" ? undefined : "Calls",
    private: false,
    emails: kind === "group" ? ["bob@example.com", "outside@example.com"] : ["bob@example.com"],
  });
}

test("a time limit belongs to the call and later joins cannot replace or reset its deadline", async () => {
  const channel = await conversation();
  const started = await meetings().join(channel.id, undefined, undefined, undefined, 5);
  const call = started.snapshot.call!;
  expect(Date.parse(call.endsAt!) - Date.parse(call.startedAt)).toBe(300_000);
  const joined = await meetings("bob").join(channel.id, undefined, undefined, call.id, 60);
  expect(joined.snapshot.call!.endsAt).toBe(call.endsAt);
  const rejoined = await meetings().join(channel.id, undefined, undefined, call.id);
  expect(rejoined.snapshot.call!.endsAt).toBe(call.endsAt);
});

test("untimed calls stay untimed when another participant asks for a time limit", async () => {
  const channel = await conversation();
  const started = await meetings().join(channel.id);
  expect(started.snapshot.call!.endsAt).toBeUndefined();
  const joined = await meetings("bob").join(channel.id, undefined, undefined, undefined, 5);
  expect(joined.snapshot.call!.endsAt).toBeUndefined();
});

test("any live participant can repeatedly add time without resetting the shared deadline", async () => {
  const channel = await conversation();
  const started = await meetings().join(channel.id, undefined, undefined, undefined, 5);
  const bob = await meetings("bob").join(channel.id);
  const input = {
    organizationId: fixture.orgA,
    conversationId: channel.id,
    callId: started.snapshot.call!.id,
    participantId: bob.participantId,
  };
  const original = Date.parse(started.snapshot.call!.endsAt!);
  await meetings("bob").extend({ ...input, minutes: 1 });
  await meetings("bob").extend({ ...input, minutes: 5 });
  const result = await meetings("bob").extend({ ...input, minutes: 10 });
  expect(Date.parse(result.call!.endsAt!)).toBe(original + 16 * 60_000);
  expect(result.call!.startedAt).toBe(started.snapshot.call!.startedAt);
  expect((await meetings().snapshot(channel.id)).call!.endsAt).toBe(result.call!.endsAt);
  expect(await rejection(meetings().extend({ ...input, minutes: 1 }))).toBeInstanceOf(
    AccessDeniedError,
  );
  await meetings("bob").leave(input);
  expect(await rejection(meetings("bob").extend({ ...input, minutes: 1 }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("adding time cannot turn an untimed call into a timed call or revive an expired call", async () => {
  const channel = await conversation();
  const started = await meetings().join(channel.id);
  const input = {
    organizationId: fixture.orgA,
    conversationId: channel.id,
    callId: started.snapshot.call!.id,
    participantId: started.participantId,
    minutes: 5 as const,
  };
  expect(await rejection(meetings().extend(input))).toBeInstanceOf(ValidationError);
  await fixture.db
    .update(meetingCalls)
    .set({ endsAt: new Date(Date.now() - 1) })
    .where(eq(meetingCalls.id, input.callId));
  expect(await rejection(meetings().extend(input))).toBeInstanceOf(ConflictError);
});

test("simultaneous top-ups from different participants do not lose added time", async () => {
  const channel = await conversation();
  const alice = await meetings().join(channel.id, undefined, undefined, undefined, 5);
  const bob = await meetings("bob").join(channel.id);
  const target = {
    organizationId: fixture.orgA,
    conversationId: channel.id,
    callId: alice.snapshot.call!.id,
  };
  await Promise.all([
    meetings().extend({ ...target, participantId: alice.participantId, minutes: 5 }),
    meetings("bob").extend({ ...target, participantId: bob.participantId, minutes: 10 }),
  ]);
  expect(Date.parse((await meetings().snapshot(channel.id)).call!.endsAt!)).toBe(
    Date.parse(alice.snapshot.call!.endsAt!) + 15 * 60_000,
  );
});

test("the server ends an expired call and every endpoint without the host being online", async () => {
  const channel = await conversation();
  const started = await meetings().join(channel.id, undefined, undefined, undefined, 5);
  const callId = started.snapshot.call!.id;
  const joined = await meetings("bob").join(channel.id);
  const connections = await fixture.db
    .insert(meetingConnections)
    .values(
      [started.participantId, joined.participantId].map((endpointId) => ({
        organizationId: fixture.orgA,
        endpointId,
        direction: "duplex" as const,
        providerSessionId: crypto.randomUUID(),
      })),
    )
    .returning();
  await fixture.db.insert(meetingTracks).values(
    connections.map((connection) => ({
      organizationId: fixture.orgA,
      endpointId: connection.endpointId,
      connectionId: connection.id,
      kind: "video" as const,
      state: "active" as const,
      providerTrackName: crypto.randomUUID(),
    })),
  );
  const endsAt = new Date(Date.now() - 1);
  await fixture.db.update(meetingCalls).set({ endsAt }).where(eq(meetingCalls.id, callId));
  expect(
    await rejection(meetings("bob").join(channel.id, undefined, undefined, callId)),
  ).toBeInstanceOf(ConflictError);
  for await (const _ of sweepMeetingState(fixture.db)) {
  }
  const [ended] = await fixture.db.select().from(meetingCalls).where(eq(meetingCalls.id, callId));
  expect(ended!.endedAt).toEqual(endsAt);
  const endpoints = await fixture.db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.callId, callId));
  expect(endpoints).toHaveLength(2);
  expect(endpoints.every((endpoint) => endpoint.endedAt !== null)).toBe(true);
  const retired = await fixture.db.select().from(meetingConnections);
  expect(retired).toHaveLength(2);
  expect(retired.every((connection) => connection.retiredAt && connection.cleanupAt)).toBe(true);
  const tracks = await fixture.db.select().from(meetingTracks);
  expect(tracks).toHaveLength(2);
  expect(tracks.every((track) => track.state === "closing")).toBe(true);
  expect((await meetings().snapshot(channel.id)).call).toBeNull();
});

test("concurrent first joins create one call and one ordinary chat root without registration", async () => {
  const channel = await conversation();
  const [a, b] = await Promise.all([meetings().join(channel.id), meetings("bob").join(channel.id)]);
  expect(a.snapshot.call!.id).toBe(b.snapshot.call!.id);
  expect(a.snapshot.call!.threadId).toBe(b.snapshot.call!.threadId);
  const calls = await fixture.db.select().from(meetingCalls);
  const messages = await fixture.db.select().from(messagingMessages);
  expect(calls).toHaveLength(1);
  expect(messages).toHaveLength(1);
  expect(messages[0]!.id).toBe(a.snapshot.call!.threadId!);
  expect(messages[0]!.threadId).toBeNull();
  const rows = await fixture.messaging("bob").listMessages(channel.id);
  expect(rows[0]!.meeting).toMatchObject({
    id: calls[0]!.id,
    threadId: messages[0]!.id,
    endedAt: null,
    participantCount: 2,
  });
  expect(rows[0]!.meeting).toEqual(
    (await messageMeetings(fixture.db, [rows[0]!.id])).get(rows[0]!.id)!.meeting,
  );
  expect(rows[0]!.canModify).toBe(false);
});

test("call messages count live people while open and distinct historical people after ending", async () => {
  const channel = await conversation();
  const alice = await meetings().join(channel.id);
  const bob = await meetings("bob").join(channel.id);
  const callId = alice.snapshot.call!.id;
  const messageId = alice.snapshot.call!.threadId!;
  const counts = async () => {
    const rows = await fixture.messaging("alice").listMessages(channel.id);
    const batch = await messageMeetings(fixture.db, [messageId]);
    return [
      rows.find((row) => row.id === messageId)?.meeting?.participantCount,
      batch.get(messageId)?.meeting?.participantCount,
    ];
  };
  expect(await counts()).toEqual([2, 2]);
  await fixture.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(0) })
    .where(eq(meetingEndpoints.id, bob.participantId));
  expect(await counts()).toEqual([1, 1]);
  const rejoined = await meetings("bob").join(channel.id);
  expect(await counts()).toEqual([2, 2]);
  const input = {
    organizationId: fixture.orgA,
    conversationId: channel.id,
    callId,
    participantId: rejoined.participantId,
  };
  await meetings("bob").leave(input);
  expect(await counts()).toEqual([1, 1]);
  await meetings().end({ conversationId: channel.id, callId });
  expect(await counts()).toEqual([2, 2]);
});

test("archiving lets a live call accept joins but prevents a replacement call", async () => {
  const channel = await conversation();
  const started = await meetings().join(channel.id);
  const callId = started.snapshot.call!.id;
  await fixture.messaging("alice").setChannelArchived(channel.id, true);
  const joined = await meetings("bob").join(channel.id);
  expect(joined.snapshot.call!.id).toBe(callId);
  await meetings().end({ conversationId: channel.id, callId });
  expect(await rejection(meetings().join(channel.id))).toBeInstanceOf(ValidationError);
  await fixture.messaging("alice").setChannelArchived(channel.id, false);
  expect((await meetings().join(channel.id)).snapshot.call!.id).not.toBe(callId);
});

test("each existing thread has its own call, reuses its chat, and rejects foreign threads", async () => {
  const channel = await conversation();
  const root = await fixture.messaging("alice").sendMessage(channel.id, "Topic");
  const another = await fixture.messaging("alice").sendMessage(channel.id, "Other topic");
  const top = await meetings().join(channel.id);
  const first = await meetings().join(channel.id, undefined, root.id);
  const second = await meetings("bob").join(channel.id, undefined, another.id);
  expect(new Set([top, first, second].map((join) => join.snapshot.call!.id)).size).toBe(3);
  expect(first.snapshot.call).toMatchObject({ threadId: root.id, scopeThreadId: root.id });
  expect((await meetings().snapshot(channel.id)).call!.id).toBe(top.snapshot.call!.id);
  expect((await meetings().snapshot(channel.id, root.id)).call!.id).toBe(first.snapshot.call!.id);
  expect(
    await rejection(meetings().join(channel.id, undefined, another.id, first.snapshot.call!.id)),
  ).toBeInstanceOf(ConflictError);
  const replies = await fixture.messaging("alice").listMessages(channel.id, root.id);
  expect(replies).toHaveLength(1);
  expect(replies[0]!.meeting!.id).toBe(first.snapshot.call!.id);
  const other = await conversation();
  expect(await rejection(meetings().join(other.id, undefined, root.id))).toBeInstanceOf(
    ValidationError,
  );
  const deleted = await fixture.messaging("alice").sendMessage(channel.id, "Deleted topic");
  await fixture.messaging("alice").deleteMessage(deleted.id);
  expect(await rejection(meetings().join(channel.id, undefined, deleted.id))).toBeInstanceOf(
    ValidationError,
  );
});

test("ended call rows remain history and expected call IDs cannot restart them", async () => {
  const channel = await conversation();
  const joined = await meetings().join(channel.id);
  const callId = joined.snapshot.call!.id;
  const input = { organizationId: fixture.orgA, conversationId: channel.id, callId };
  const bob = await meetings("bob").join(channel.id, undefined, undefined, callId);
  await meetings("bob").leave({ ...input, participantId: bob.participantId });
  const rejoined = await meetings("bob").join(channel.id, undefined, undefined, callId);
  await meetings("bob").leave({ ...input, participantId: rejoined.participantId });
  await meetings().end({ conversationId: channel.id, callId });
  const rows = await fixture.messaging("alice").listMessages(channel.id);
  expect(rows[0]!.meeting!.endedAt).not.toBeNull();
  expect(rows[0]!.meeting!.participantCount).toBe(2);
  expect(rows[0]!.meeting).toEqual(
    (await messageMeetings(fixture.db, [rows[0]!.id])).get(rows[0]!.id)!.meeting,
  );
  expect(await rejection(meetings().join(channel.id, undefined, undefined, callId))).toBeInstanceOf(
    ConflictError,
  );
  expect(await fixture.db.select().from(meetingCalls)).toHaveLength(1);
  const next = await meetings().join(channel.id);
  expect(next.snapshot.call!.id).not.toBe(callId);
  expect(await fixture.messaging("alice").listMessages(channel.id)).toHaveLength(2);
});

test("the thread of a conversation call resolves to that same live call", async () => {
  const channel = await conversation();
  const started = await meetings().join(channel.id);
  const call = started.snapshot.call!;
  expect((await meetings().snapshot(channel.id, call.threadId)).call).toMatchObject({
    id: call.id,
    threadId: call.threadId,
  });
  const joined = await meetings("bob").join(channel.id, undefined, call.threadId, call.id);
  expect(joined.snapshot.call!.id).toBe(call.id);
  expect(joined.snapshot.call!.scopeThreadId).toBeUndefined();
  expect(await fixture.db.select().from(meetingCalls)).toHaveLength(1);
  expect(await fixture.db.select().from(messagingMessages)).toHaveLength(1);
});

test("call rows and chat roots cannot be edited, deleted, or moved", async () => {
  const channel = await conversation();
  const root = await fixture.messaging("alice").sendMessage(channel.id, "Topic");
  await meetings().join(channel.id, undefined, root.id);
  const [row] = await fixture.messaging("alice").listMessages(channel.id, root.id);
  expect(
    await rejection(fixture.messaging("alice").editMessage(row!.id, "Changed")),
  ).toBeInstanceOf(ValidationError);
  expect(await rejection(fixture.messaging("alice").deleteMessage(row!.id))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(fixture.messaging("alice").deleteMessage(root.id))).toBeInstanceOf(
    ValidationError,
  );
  const context = new RepositoryContext(fixture.db, {
    organizationId: fixture.orgA,
    actorEntityId: fixture.alice,
  });
  expect(
    await rejection(
      moveMessages(
        context,
        { userId: "alice", organizationId: fixture.orgA },
        { messageIds: [row!.id], to: "top_level" },
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  const foreign = await conversation();
  const foreignRoot = await fixture.messaging("alice").sendMessage(foreign.id, "Foreign");
  expect(
    await rejection(
      fixture.db
        .update(meetingCalls)
        .set({ threadId: foreignRoot.id })
        .where(eq(meetingCalls.messageId, row!.id)),
    ),
  ).toBeInstanceOf(Error);
});

for (const kind of ["channel", "dm", "group"] as const)
  test(`${kind} calls ring eligible humans only when a call starts`, async () => {
    const channel = await conversation(kind);
    const joined = await meetings().join(channel.id);
    let rings = await fixture.db.select().from(meetingRings);
    expect(rings).toHaveLength(1);
    expect(rings[0]!.targetActorEntityId).toBe(fixture.bob);
    await meetings("bob").join(channel.id, undefined, undefined, joined.snapshot.call!.id);
    rings = await fixture.db.select().from(meetingRings);
    expect(rings).toHaveLength(1);
    const root = await fixture.messaging("alice").sendMessage(channel.id, "Thread");
    const thread = await meetings().join(channel.id, undefined, root.id);
    rings = await fixture.db.select().from(meetingRings);
    expect(rings).toHaveLength(2);
    expect(rings.find((ring) => ring.callId === thread.snapshot.call!.id)).toMatchObject({
      targetActorEntityId: fixture.bob,
    });
  });

test("unverified humans cannot discover or start calls", async () => {
  const channel = await conversation();
  await fixture.db.update(user).set({ emailVerified: false }).where(eq(user.id, "alice"));
  expect(await rejection(meetings().snapshot(channel.id))).toBeInstanceOf(AccessDeniedError);
});

test("call announcements do not admit agent work and agent-only conversations reject calls", async () => {
  const agent = await ownedAgent(fixture);
  const chat = fixture.messaging("alice");
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Team",
    agentIds: [agent.agentId],
  });
  await meetings().join(channel.id);
  expect(await fixture.db.select().from(agentWorkItems)).toEqual([]);
  const dm = await chat.createConversation({ kind: "agent_dm", agentIds: [agent.agentId] });
  expect(await rejection(meetings().join(dm.id))).toBeInstanceOf(AccessDeniedError);
});
