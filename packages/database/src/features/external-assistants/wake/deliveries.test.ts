import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { setupDatabase } from "../../../testing/database/database";
import { assistantSettings } from "../identity/test-support";
import { asAssistant, assistantDm, inboxOf } from "../inbox/test-support";
import { claimWakes, finishWake, loadWake, wakeAttemptLimit, type ClaimedWake } from "./deliveries";
import { channelOf, grokAssistant, wakesOf, webhookChannel } from "./test-support";
import { externalWakeChannels, externalWakeDeliveries } from "./wake.schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

/** A Grok assistant with a webhook and `count` waiting wakes, one per DM message. */
async function waiting(count = 1, name = "Grok") {
  const assistant = await grokAssistant(f, name);
  const channel = await webhookChannel(f, assistant.id);
  const dm = await assistantDm(f, assistant);
  for (let index = 0; index < count; index++)
    await f.messaging("alice").sendMessage(dm.id, `Task ${index}`);
  return { assistant, channel, dm };
}

const ownerHint: RealtimeHint = { audience: realtimeKeys.user("alice"), domain: "agents" };

test("a claim takes each due wake once, as attempt 1, and leases it", async () => {
  const { channel } = await waiting(2);
  const claimed = await claimWakes(f.db);
  expect(claimed).toHaveLength(2);
  expect(claimed[0]).toMatchObject({ channelId: channel.id, attempt: 1 });
  // Leased 5 minutes on: a second claim finds nothing due.
  expect(await claimWakes(f.db)).toEqual([]);
});

test("a wake loads with its channel and item while all still need it", async () => {
  const { assistant } = await waiting();
  const [claimed] = await claimWakes(f.db);
  const [item] = await inboxOf(f, assistant.id);
  expect(await loadWake(f.db, claimed!)).toEqual({
    kind: "webhook",
    url: "https://hooks.example.com/routine",
    secretCiphertext: "$ba$1$sealed",
    assistantId: assistant.id,
    item: {
      id: item!.id,
      reason: "direct_message",
      sourceRef: item!.sourceRef,
      createdAt: item!.createdAt,
    },
  });
});

test("a wake is no longer needed for a handled item, a turned-off assistant or an ended channel", async () => {
  const { assistant, channel } = await waiting(3);
  const [first, second, third] = await claimWakes(f.db);
  const items = await inboxOf(f, assistant.id);
  const handled = items.find((item) => item.id === first!.itemId)!;
  await asAssistant(f, assistant).acknowledge({
    itemId: handled.id,
    state: "handled",
    expectedRevision: handled.revision,
  });
  expect(await loadWake(f.db, first!)).toBeNull();
  expect(await loadWake(f.db, second!)).not.toBeNull();
  const settings = assistantSettings(f.db, "alice", f.orgA);
  await settings.update({ id: assistant.id, enabled: false });
  expect(await loadWake(f.db, second!)).toBeNull();
  await settings.update({ id: assistant.id, enabled: true });
  await f.db
    .update(externalWakeChannels)
    .set({ endedAt: new Date(), endedReason: "gone" })
    .where(eq(externalWakeChannels.id, channel.id));
  expect(await loadWake(f.db, third!)).toBeNull();
  await finishWake(f.db, first!, "skipped");
  expect((await wakesOf(f)).map((wake) => wake.id)).not.toContain(first!.id);
});

test("only the current unfinished attempt can load a wake", async () => {
  await waiting();
  const [first] = await claimWakes(f.db);
  await f.db.update(externalWakeDeliveries).set({ dueAt: sql`now()` });
  const [next] = await claimWakes(f.db);
  expect(await loadWake(f.db, first!)).toBeNull();
  expect(await loadWake(f.db, next!)).not.toBeNull();
  await finishWake(f.db, next!, "sent");
  expect(await loadWake(f.db, next!)).toBeNull();
});

test("a sent wake verifies the channel once, hints only for that change, and leaves the queue", async () => {
  const { channel } = await waiting(2);
  const [first, second] = await claimWakes(f.db);
  expect(await finishWake(f.db, first!, "sent")).toEqual(ownerHint);
  const verified = await channelOf(f, channel.id);
  expect(verified).toMatchObject({ lastStatus: "sent", refusals: 0, endedAt: null });
  expect(verified.verifiedAt).toBeInstanceOf(Date);
  expect(verified.lastDeliveryAt).toBeInstanceOf(Date);
  // A second sent wake changes nothing the settings show: no hint.
  expect(await finishWake(f.db, second!, "sent")).toBeNull();
  expect((await channelOf(f, channel.id)).verifiedAt).toEqual(verified.verifiedAt);
  expect(await wakesOf(f)).toEqual([]);
});

test("a failed wake waits 2^attempt × 30 s, and after the last attempt it counts as failed", async () => {
  const { channel } = await waiting();
  const [claimed] = await claimWakes(f.db);
  expect(await finishWake(f.db, claimed!, "retry")).toBeNull();
  const [row] = await f.db
    .select({
      wait: sql<number>`extract(epoch from ${externalWakeDeliveries.dueAt} - now())`,
    })
    .from(externalWakeDeliveries);
  // Attempt 1: 60 s.
  const wait = Number(row!.wait);
  expect(wait).toBeGreaterThan(55);
  expect(wait).toBeLessThanOrEqual(60);
  const last: ClaimedWake = { ...claimed!, attempt: wakeAttemptLimit };
  await f.db
    .update(externalWakeDeliveries)
    .set({ attempts: wakeAttemptLimit })
    .where(eq(externalWakeDeliveries.id, claimed!.id));
  expect(await finishWake(f.db, last, "retry")).toEqual(ownerHint);
  expect(await wakesOf(f)).toEqual([]);
  expect(await channelOf(f, channel.id)).toMatchObject({ lastStatus: "failed", endedAt: null });
});

test("410 ends the channel at once; refusals end it on the third in a row; a sent wake resets them", async () => {
  const gone = await waiting();
  const [goneWake] = await claimWakes(f.db);
  await finishWake(f.db, goneWake!, "gone");
  expect(await channelOf(f, gone.channel.id)).toMatchObject({
    endedReason: "gone",
    lastStatus: "gone",
  });

  const refused = await waiting(4, "Refused Grok");
  const claimed = await claimWakes(f.db);
  await finishWake(f.db, claimed[0]!, "refused");
  await finishWake(f.db, claimed[1]!, "sent");
  expect(await channelOf(f, refused.channel.id)).toMatchObject({ refusals: 0, endedAt: null });
  await finishWake(f.db, claimed[2]!, "refused");
  await finishWake(f.db, claimed[3]!, "refused");
  expect(await channelOf(f, refused.channel.id)).toMatchObject({ refusals: 2, endedAt: null });
  const more = await f.messaging("alice").sendMessage(refused.dm.id, "One more");
  expect(more.id).toBeDefined();
  const [third] = await claimWakes(f.db);
  expect(await finishWake(f.db, third!, "refused")).toEqual(ownerHint);
  const ended = await channelOf(f, refused.channel.id);
  expect(ended).toMatchObject({ refusals: 3, endedReason: "refused", lastStatus: "refused" });
  expect(ended.endedAt).toBeInstanceOf(Date);
});

test("an attempt that is no longer current changes nothing", async () => {
  const { channel } = await waiting();
  const [claimed] = await claimWakes(f.db);
  await finishWake(f.db, { ...claimed!, attempt: claimed!.attempt + 1 }, "gone");
  expect(await wakesOf(f)).toHaveLength(1);
  expect((await channelOf(f, channel.id)).endedAt).toBeNull();
});
