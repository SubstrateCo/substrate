import type { Committed } from "../../core/effects";
import { setupDatabase } from "../../testing/database/database";
import { usersInCall } from "./presence";
import { sweepMeetingState } from "./repository";
import { meetingEndpoints } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const presenceHints = (committed: Committed<unknown>) =>
  committed.hints.filter((hint) => hint.domain === "presence-calls").map((hint) => hint.audience);

test("an endpoint's start and end tell presence about its person, and a heartbeat does not", async () => {
  await f.verifyEmails();
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  const channel = await alice.messaging.createConversation({
    kind: "channel",
    name: "Calls",
    private: true,
    emails: ["bob@example.com"],
  });
  const conversationId = channel.result.id;
  const joined = await alice.meetings.join(conversationId);
  expect(presenceHints(joined)).toEqual([["user", "alice"]]);
  expect(await usersInCall(f.db, ["alice", "bob"])).toEqual(new Set(["alice"]));
  const a = {
    organizationId: f.orgA,
    conversationId,
    callId: joined.result.snapshot.call!.id,
    participantId: joined.result.participantId,
  };
  const beat = {
    sources: { microphone: false, camera: false, screen: false },
    receiveAudio: false,
    receiveVideo: false,
    receiveScreen: false,
    demands: [],
  };
  expect(presenceHints(await alice.meetings.heartbeat({ ...a, ...beat }))).toEqual([]);
  const bobJoined = await bob.meetings.join(conversationId, undefined, undefined, a.callId);
  expect(presenceHints(bobJoined)).toEqual([["user", "bob"]]);
  const left = await bob.meetings.leave({ ...a, participantId: bobJoined.result.participantId });
  expect(presenceHints(left)).toEqual([["user", "bob"]]);
  const removed = await alice.meetings.remove({
    ...a,
    participantId: bobJoined.result.participantId,
  });
  expect(presenceHints(removed)).toEqual([]);
  expect(await usersInCall(f.db, ["alice", "bob"])).toEqual(new Set(["alice"]));
  await f.db
    .update(meetingEndpoints)
    .set({ heartbeatAt: new Date(0) })
    .where(eq(meetingEndpoints.id, a.participantId));
  const swept: unknown[] = [];
  for await (const committed of sweepMeetingState(f.db)) swept.push(...presenceHints(committed));
  expect(swept).toEqual([["user", "alice"]]);
  expect(await usersInCall(f.db, ["alice", "bob"])).toEqual(new Set());
});
