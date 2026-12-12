import { measureDatabaseWork } from "../../measurement";
import { member, user } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { meetingCalls, meetingEndpoints } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function addPerson(id: string) {
  await f.db.insert(user).values({ id, name: id, email: `${id}@example.com`, emailVerified: true });
  await f.db.insert(member).values({
    id: `${id}-member`,
    userId: id,
    organizationId: f.orgA,
    role: "member",
  });
}

async function started(kind: "channel" | "dm" | "group" = "channel") {
  await f.verifyEmails();
  if (kind === "group") await addPerson("third");
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  const channel = await alice.messaging.createConversation({
    kind,
    name: kind === "dm" ? undefined : "Call summaries",
    private: true,
    emails: kind === "group" ? ["bob@example.com", "third@example.com"] : ["bob@example.com"],
  });
  const conversationId = channel.result.id;
  const joined = await alice.meetings.join(conversationId);
  return { alice, bob, conversationId, joined: joined.result };
}

test.each(["channel", "dm", "group"] as const)(
  "%s summaries show only that conversation's live participants",
  async (kind) => {
    const { alice, bob, conversationId, joined } = await started(kind);
    expect(await bob.meetings.summaries()).toEqual([
      {
        conversationId,
        participantCount: 1,
        participants: [{ actorId: f.alice, name: "Alice", image: null }],
      },
    ]);
    const second = await bob.meetings.join(conversationId);
    expect((await alice.meetings.summaries())[0]?.participantCount).toBe(2);
    await bob.meetings.leave({
      organizationId: f.orgA,
      conversationId,
      callId: joined.snapshot.call!.id,
      participantId: second.result.participantId,
    });
    expect((await alice.meetings.summaries())[0]?.participants).toEqual([
      { actorId: f.alice, name: "Alice", image: null },
    ]);
    await alice.meetings.end({ conversationId, callId: joined.snapshot.call!.id });
    expect(await bob.meetings.summaries()).toEqual([]);
  },
);

test("calling elsewhere does not mark a DM, and private calls stay hidden from non-members", async () => {
  const { alice, conversationId } = await started();
  const dm = await alice.messaging.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const own = await alice.meetings.summaries();
  expect(own.map((summary) => summary.conversationId)).toEqual([conversationId]);
  expect(own.some((summary) => summary.conversationId === dm.result.id)).toBe(false);
  const outsider = await f.forSession("outsider", f.orgB);
  expect(await outsider.meetings.summaries()).toEqual([]);
  const privateCall = await alice.messaging.createConversation({
    kind: "channel",
    name: "Alice only",
    private: true,
  });
  await alice.meetings.join(privateCall.result.id);
  const bob = await f.forSession("bob");
  expect((await bob.meetings.summaries()).map((summary) => summary.conversationId)).toEqual([
    conversationId,
  ]);
});

test("thread calls aggregate people once and omit retired endpoints", async () => {
  const { alice, conversationId, joined } = await started();
  const message = await alice.messaging.sendMessage(conversationId, "Thread");
  const thread = await alice.meetings.join(conversationId, undefined, message.result.id);
  expect((await alice.meetings.summaries())[0]?.participantCount).toBe(1);
  await f.db
    .update(meetingEndpoints)
    .set({ endedAt: new Date() })
    .where(eq(meetingEndpoints.id, joined.participantId));
  expect((await alice.meetings.summaries())[0]?.participantCount).toBe(1);
  await f.db
    .update(meetingCalls)
    .set({ endedAt: new Date() })
    .where(eq(meetingCalls.id, thread.result.snapshot.call!.id));
  expect(await alice.meetings.summaries()).toEqual([]);
});

test("one summary statement serves five conversations without per-conversation reads", async () => {
  const { alice } = await started();
  for (let index = 0; index < 4; index++) {
    const channel = await alice.messaging.createConversation({
      kind: "channel",
      name: `Budget ${index}`,
      private: true,
    });
    await alice.meetings.join(channel.result.id);
  }
  const measured = await measureDatabaseWork(() => alice.meetings.summaries());
  expect(measured.result).toHaveLength(5);
  expect(measured.result.every((summary) => summary.participantCount === 1)).toBe(true);
  expect(measured.statements).toBe(1);
});

test("previews return three stable identities and count every distinct participant", async () => {
  const { alice, bob, conversationId } = await started();
  await bob.meetings.join(conversationId);
  for (const id of ["third", "fourth", "fifth"]) {
    await addPerson(id);
    await alice.messaging.addMembers(conversationId, [`${id}@example.com`]);
    const person = await f.forSession(id);
    await person.meetings.join(conversationId);
  }
  const [summary] = await alice.meetings.summaries();
  expect(summary?.participantCount).toBe(5);
  expect(summary?.participants).toHaveLength(3);
  expect(summary?.participants.map((person) => person.actorId)).toEqual(
    summary?.participants.map((person) => person.actorId).toSorted(),
  );
  expect(await alice.meetings.summaries()).toEqual([summary!]);
});

test("revoked membership hides the call and removes the participant before media cleanup", async () => {
  const { alice, bob, conversationId } = await started();
  await bob.meetings.join(conversationId);
  await alice.messaging.removeMember(conversationId, f.bob);
  expect(await bob.meetings.summaries()).toEqual([]);
  expect((await alice.meetings.summaries())[0]?.participants).toEqual([
    { actorId: f.alice, name: "Alice", image: null },
  ]);
});

test("partner call previews require sharing and disappear when the organization disconnects", async () => {
  const { alice, conversationId } = await started();
  const partner = await f.forSession("outsider", f.orgB);
  const invitation = await alice.connections.invite("outside@example.com");
  await partner.sharing.accept(invitation.result.id);
  expect(await partner.meetings.summaries()).toEqual([]);
  await alice.sharing.shareWithOrganization(conversationId, f.orgB);
  expect(await partner.meetings.summaries()).toEqual([]);
  await alice.messaging.addMembers(conversationId, ["outside@example.com"]);
  expect((await partner.meetings.summaries())[0]?.participants).toEqual([
    { actorId: f.alice, name: "Alice", image: null },
  ]);
  await partner.meetings.join(conversationId);
  expect((await alice.meetings.summaries())[0]?.participantCount).toBe(2);
  const { connections } = await alice.connections.list();
  await alice.connections.disconnect(connections[0]!.id);
  expect(await partner.meetings.summaries()).toEqual([]);
  expect((await alice.meetings.summaries())[0]?.participants).toEqual([
    { actorId: f.alice, name: "Alice", image: null },
  ]);
});
