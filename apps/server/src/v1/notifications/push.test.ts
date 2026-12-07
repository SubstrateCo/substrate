import { createRepositories } from "@substrate/database";
import { nativePushDevices, session } from "@substrate/database/schema";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { fakeTimers } from "../../shared/test-support";
import { receiptDelayMs, type ExpoMessage } from "./expo-push";
import { createPush } from "./push";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("idle push delivery reads at start and every 5 minutes, not every 30 s", async () => {
  const clock = fakeTimers(0, () => push.idle());
  const reads: number[] = [];
  const { db } = recordQueries(() => reads.push(clock.timers.now()));
  const push = createPush({
    db,
    config: { publicKey: "public", privateKey: "private", subject: "mailto:ops@example.com" },
    native: { provider: "expo", apiURL: "https://expo.test/push" },
    webURL: "https://app.example.com",
    timers: clock.timers,
  });
  const stop = push.start();
  await clock.advance(10 * 60_000);
  // Each run clears stale pushes, then claims due ones: once for notifications, once for agent items.
  expect(reads).toEqual([0, 300_000, 600_000].flatMap((at) => [at, at, at, at]));
  await stop();
});

test("a message reaches the recipient's phone through Expo, and a dead token is forgotten from its receipt", async () => {
  await f.verifyEmails();
  const sessionId = "bob-phone";
  await f.db.insert(session).values({
    id: sessionId,
    userId: "bob",
    token: `${sessionId}-token`,
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });
  const { push: devices } = await createRepositories(f.db).forOwnerSession({ userId: "bob" });
  const token = "ExponentPushToken[bob]";
  await devices.saveDevice(sessionId, { provider: "expo", token, platform: "ios" });
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await alice.sendMessage(dm.id, "Ready to ship");

  const sent: ExpoMessage[][] = [];
  const receiptReads: string[][] = [];
  const clock = fakeTimers(0, () => push.idle());
  const push = createPush({
    db: f.db,
    native: { provider: "expo", apiURL: "https://expo.test/push" },
    webURL: "https://app.example.com/",
    timers: clock.timers,
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      if (url.endsWith("/send")) {
        sent.push(body);
        return Response.json({ data: [{ status: "ok", id: "ticket-1" }] });
      }
      receiptReads.push(body.ids);
      return Response.json({
        data: { "ticket-1": { status: "error", details: { error: "DeviceNotRegistered" } } },
      });
    },
  });
  const stop = push.start();
  await clock.advance(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject([
    {
      to: token,
      title: "New message",
      body: "Open Substrate to see it.",
      priority: "normal",
      badge: 1,
      threadId: `conversation:${dm.id}`,
      data: { tag: `conversation:${dm.id}`, badge: 1 },
    },
  ]);
  expect(sent[0]![0]!.data.url).toStartWith("https://app.example.com/messages?");

  await clock.advance(receiptDelayMs);
  expect(receiptReads).toEqual([["ticket-1"]]);
  expect(await f.db.select().from(nativePushDevices)).toEqual([]);
  await stop();
});
