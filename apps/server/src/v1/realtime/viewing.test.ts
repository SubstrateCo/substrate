import { realtimeKeys } from "@substrate/contracts/realtime";
import { endHeldViews, extendHeldViews } from "@substrate/database/trusted";

import { commit } from "../../../../../packages/database/src/core/effects";
import { messagingReadPositions } from "../../../../../packages/database/src/features/messaging/read-state/read-state.schema";
import { createMessagingService } from "../../../../../packages/database/src/features/messaging/service";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { createRealtimeHub, type Transport } from "./hub";
import { testReceiver } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

/** One server instance: its own hub, the shared database. */
function instance() {
  return createRealtimeHub({
    authenticate: async () =>
      testReceiver({ userId: "bob", organizationId: f.orgA, actorId: f.bob }),
    recipients: async () => () => true,
    reportFailure: () => {
      throw new Error("Unexpected realtime failure");
    },
    viewing: {
      extend: (views) => extendHeldViews(f.db, views),
      end: (views) => endHeldViews(f.db, views),
    },
  });
}

async function connect(hub: ReturnType<typeof instance>) {
  const connection = await hub.reserve(new Headers(), f.orgA);
  if (!connection) throw new Error("Reservation rejected");
  const transport: Transport = {
    send: (data) => data.length,
    close: () => {},
    terminate: () => {},
    ping: () => {},
    bufferedAmount: () => 0,
  };
  await hub.open(connection, transport);
  return connection;
}

const send = (conversationId: string, body: string) =>
  commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).sendMessage(
      conversationId,
      body,
    ),
  );
const bobAlert = () => ({
  audience: realtimeKeys.actor(f.orgA, f.bob),
  domain: "notifications" as const,
});
/** As if the read's lease ran down without a renewal, to one second left. */
const runDown = () =>
  f.db
    .update(messagingReadPositions)
    .set({ viewingUntil: new Date(Date.now() + 1000) })
    .where(eq(messagingReadPositions.actorEntityId, f.bob));

test("a lease held on one instance reads messages sent through any instance; when that instance stops, the lease ends", async () => {
  await f.verifyEmails();
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = (await send(dm.id, "first")).result;
  // The pane's read starts the lease, as `POST /messaging/read` with `viewing` does.
  await f.messaging("bob").markRead(dm.id, first.id, { viewing: true });
  const a = instance();
  const b = instance();
  const desk = await connect(a);
  a.message(desk, { type: "viewing", views: [{ conversationId: dm.id }] });
  await runDown();
  // Instance A keeps the lease alive; the client sends nothing.
  await a.tick();
  const [renewed] = await f.db
    .select({ until: messagingReadPositions.viewingUntil })
    .from(messagingReadPositions)
    .where(eq(messagingReadPositions.actorEntityId, f.bob));
  expect(renewed!.until!.getTime()).toBeGreaterThan(Date.now() + 10_000);
  // The send runs anywhere (here: no hub at all) and reads the shared lease.
  const watched = await send(dm.id, "while Bob looks");
  expect(watched.hints).not.toContainEqual(bobAlert());
  expect(await f.messaging("bob").unreadCounts()).toEqual([]);
  // Instance B holds nothing for Bob: its tick extends nothing.
  await connect(b);
  await b.tick();
  // Instance A crashes: it extends nothing more, and its socket close never runs.
  await runDown();
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const missed = await send(dm.id, "after Bob's instance stopped");
  expect(missed.hints).toContainEqual(bobAlert());
  expect(await f.messaging("bob").unreadCounts()).toMatchObject([
    { firstUnreadMessageId: missed.result.id },
  ]);
  await b.stop();
});

test("closing the socket ends its lease at once", async () => {
  await f.verifyEmails();
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const first = (await send(dm.id, "first")).result;
  await f.messaging("bob").markRead(dm.id, first.id, { viewing: true });
  const hub = instance();
  const desk = await connect(hub);
  hub.message(desk, { type: "viewing", views: [{ conversationId: dm.id }] });
  hub.close(desk);
  // The end runs in the background; wait for the row.
  for (let attempt = 0; attempt < 50; attempt++) {
    const rows = await f.db
      .select({ until: messagingReadPositions.viewingUntil })
      .from(messagingReadPositions)
      .where(eq(messagingReadPositions.actorEntityId, f.bob));
    if (rows.some((row) => row.until === null)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const after = await send(dm.id, "after the window closed");
  expect(after.hints).toContainEqual(bobAlert());
  await hub.stop();
});
