import { writePresencePreferences } from "@substrate/database/trusted";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { value } from "../meetings/test-support";
import { createPresenceService } from "./service";
import { presenceFixture } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();
const service = createPresenceService({ db: f.db, publish: async (committed) => committed.result });

async function viewer(userId: string, organizationId = f.orgA) {
  return {
    ...scopeFixture(),
    userId,
    organizationId,
    repositories: await f.forSession(userId, organizationId),
  };
}
const ask = async (scope: Awaited<ReturnType<typeof viewer>>, actorId: string) =>
  value(await service.call(scope, { actorId }));

test("a viewer who may join a channel call sees where it is; others see only that the person is in one", async () => {
  const s = await presenceFixture(f);
  const bob = await viewer("bob");
  // The outsider sees Alice's presence through a shared channel, but cannot open Planning.
  const outsider = await viewer("outsider", f.orgB);
  expect(await ask(bob, f.alice)).toEqual({ inCall: false });
  const planning = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Planning",
    private: true,
    emails: ["bob@example.com"],
  });
  const joined = await (await f.forSession("alice")).meetings.join(planning.id);
  expect(await ask(bob, f.alice)).toEqual({
    inCall: true,
    call: {
      conversationId: planning.id,
      callId: joined.result.snapshot.call!.id,
      threadId: null,
      kind: "channel",
      name: "Planning",
      private: true,
      participants: [],
    },
  });
  expect(await ask(outsider, f.alice)).toEqual({ inCall: true, call: null });
  await writePresencePreferences(f.db, s.alice, { partnerSharing: false });
  expect(await ask(outsider, f.alice)).toEqual({ inCall: false });
  expect(await ask(bob, f.alice)).toMatchObject({ inCall: true });
  await writePresencePreferences(f.db, s.alice, { mode: "offline" });
  expect(await ask(bob, f.alice)).toEqual({ inCall: false });
});

test("a direct message call names the other people in it only to a viewer in the conversation", async () => {
  await presenceFixture(f);
  const outsider = await viewer("outsider", f.orgB);
  const dm = await f.messaging("alice").createConversation({
    kind: "dm",
    emails: ["bob@example.com"],
  });
  await (await f.forSession("alice")).meetings.join(dm.id);
  await (await f.forSession("bob")).meetings.join(dm.id);
  expect(await ask(await viewer("bob"), f.alice)).toMatchObject({
    inCall: true,
    call: { conversationId: dm.id, kind: "dm", name: null, participants: ["Bob"] },
  });
  expect(await ask(outsider, f.alice)).toEqual({ inCall: true, call: null });
});
