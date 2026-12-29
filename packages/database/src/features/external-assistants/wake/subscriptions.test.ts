import { eventSubscriptionLimits } from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants, userAgents } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { raceCommit } from "../../../testing/locks";
import { recordQueries } from "../../../testing/queries";
import { disconnectExternalOAuth } from "../identity/oauth-connection";
import { assistantSettings } from "../identity/test-support";
import { assistantDm, externalAssistant } from "../inbox/test-support";
import { finishWake, loadWake } from "./deliveries";
import {
  eventSubscriptionSlot,
  eventSubscriptionState,
  subscribeEvents,
  unsubscribeEvents,
} from "./subscriptions";
import { channelOf, claimWakes, wakesOf } from "./test-support";
import { externalWakeChannels } from "./wake.schema";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const credential = { oauthConnectedAt: new Date(Date.now() - 60_000) };

/** Alice's ChatGPT assistant, whose client subscribes to MCP events by itself. */
async function dotsAssistant(name = "Dots") {
  const assistant = await externalAssistant(f, "alice", name);
  await f.db
    .update(userAgents)
    .set({ provider: "openai_dots" })
    .where(eq(userAgents.id, assistant.id));
  await f.db
    .update(externalAssistants)
    .set(credential)
    .where(eq(externalAssistants.userAgentId, assistant.id));
  return assistant;
}

const inAnHour = () => new Date(Date.now() + 60 * 60_000);
const hook = (n: number) => `https://chatgpt.example/hooks/${n}`;

function subscribe(assistantId: string, url = hook(1), values: { expiresAt?: Date } = {}) {
  return subscribeEvents(f.db, {
    slot: "new",
    credential,
    assistantId,
    userId: "alice",
    url,
    secretCiphertext: `$ba$1$sealed-${url}`,
    expiresAt: values.expiresAt ?? inAnHour(),
  });
}

const subscriptionsOf = (assistantId: string) =>
  f.db
    .select()
    .from(externalWakeChannels)
    .where(
      and(
        eq(externalWakeChannels.assistantId, assistantId),
        eq(externalWakeChannels.kind, "mcp_event"),
      ),
    );

const expire = (channelId: string) =>
  f.db
    .update(externalWakeChannels)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(externalWakeChannels.id, channelId));

test("a renewal keeps the subscription's row, replaces its secret and moves its expiry", async () => {
  const assistant = await dotsAssistant();
  expect(await eventSubscriptionSlot(f.db, assistant.id, hook(1))).toBe("new");
  const created = await subscribe(assistant.id);
  expect(created).toMatchObject({
    result: { refused: undefined },
    hints: [{ audience: realtimeKeys.user("alice"), domain: "agents" }],
  });
  const [first] = await subscriptionsOf(assistant.id);
  expect(await eventSubscriptionSlot(f.db, assistant.id, hook(1))).toEqual({ renewal: first!.id });

  const later = new Date(Date.now() + 2 * 60 * 60_000);
  const recorded = recordQueries();
  await subscribeEvents(recorded.db, {
    slot: { renewal: first!.id },
    credential,
    assistantId: assistant.id,
    userId: "alice",
    url: hook(1),
    secretCiphertext: "$ba$1$rotated",
    expiresAt: later,
  });
  expect(await subscriptionsOf(assistant.id)).toEqual([
    { ...first!, secretCiphertext: "$ba$1$rotated", expiresAt: later },
  ]);
  expect(recorded.queries.filter((q) => q.includes("external_wake_channels"))).toHaveLength(1);
});

test("an assistant holds at most 5 live subscriptions; ended and expired ones make room", async () => {
  const assistant = await dotsAssistant();
  const max = eventSubscriptionLimits.perAssistant;
  for (let n = 0; n < max; n++)
    expect((await subscribe(assistant.id, hook(n))).result).toEqual({ refused: undefined });
  expect(await eventSubscriptionSlot(f.db, assistant.id, hook(max))).toBe("full");
  expect((await subscribe(assistant.id, hook(max))).result).toEqual({ refused: "limit" });
  // A held subscription still renews at the limit.
  expect(await eventSubscriptionSlot(f.db, assistant.id, hook(0))).toHaveProperty("renewal");
  expect((await subscribe(assistant.id, hook(0))).result).toEqual({ refused: undefined });

  const [oldest] = await subscriptionsOf(assistant.id);
  await expire(oldest!.id);
  expect((await subscribe(assistant.id, hook(max))).result).toEqual({ refused: undefined });
  // The expired row was deleted by that subscribe: no loop collects them.
  const urls = (await subscriptionsOf(assistant.id)).map((row) => row.url);
  expect(urls).toHaveLength(max);
  expect(urls).not.toContain(oldest!.url);
});

test("competing callbacks share one URL and cannot both take the last slot", async () => {
  const { id } = await dotsAssistant();
  const max = eventSubscriptionLimits.perAssistant;
  const compete = (first: number, second: number) =>
    raceCommit(
      (tx) =>
        subscribeEvents(tx, {
          assistantId: id,
          credential,
          userId: "alice",
          slot: "new",
          url: hook(first),
          secretCiphertext: "sealed",
          expiresAt: inAnHour(),
        }),
      () => subscribe(id, hook(second)),
    );
  expect((await compete(0, 0)).result.refused).toBeUndefined();
  expect(await subscriptionsOf(id)).toHaveLength(1);
  for (let n = 1; n < max - 1; n++) await subscribe(id, hook(n));
  expect((await compete(max - 1, max)).result.refused).toBe("limit");
  expect(await subscriptionsOf(id)).toHaveLength(max);
});

test("a renewal racing unsubscribe cannot recreate an unverified channel", async () => {
  const { id } = await dotsAssistant();
  await subscribe(id);
  const [channel] = await subscriptionsOf(id);
  const input = { assistantId: id, userId: "alice", credential, url: hook(1) };
  const result = await raceCommit(
    (tx) => unsubscribeEvents(tx, input),
    () =>
      subscribeEvents(f.db, {
        ...input,
        slot: { renewal: channel!.id },
        secretCiphertext: "rotated",
        expiresAt: inAnHour(),
      }),
  );
  expect(result).toMatchObject({ result: { refused: "stale" }, hints: [] });
  expect(await subscriptionsOf(id)).toEqual([]);
});

test("a preflight renewal cannot overwrite a replacement at the same URL", async () => {
  const { id } = await dotsAssistant();
  await subscribe(id);
  const [first] = await subscriptionsOf(id);
  await expire(first!.id);
  await subscribe(id);
  const result = await subscribeEvents(f.db, {
    assistantId: id,
    credential,
    userId: "alice",
    url: hook(1),
    slot: { renewal: first!.id },
    secretCiphertext: "stale",
    expiresAt: inAnHour(),
  });
  expect(result).toMatchObject({ result: { refused: "stale" }, hints: [] });
  const [current] = await subscriptionsOf(id);
  expect(current!.id).not.toBe(first!.id);
  expect(current!.secretCiphertext).toBe(`$ba$1$sealed-${hook(1)}`);
});

test("unsubscribe deletes the subscription and its waiting wakes, and again does nothing", async () => {
  const assistant = await dotsAssistant();
  await subscribe(assistant.id);
  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "Are you there?");
  expect(await wakesOf(f)).toHaveLength(1);

  const removed = await unsubscribeEvents(f.db, {
    credential,
    assistantId: assistant.id,
    userId: "alice",
    url: hook(1),
  });
  expect(removed.hints).toHaveLength(1);
  expect(await subscriptionsOf(assistant.id)).toEqual([]);
  expect(await wakesOf(f)).toEqual([]);
  const again = await unsubscribeEvents(f.db, {
    credential,
    assistantId: assistant.id,
    userId: "alice",
    url: hook(1),
  });
  expect(again).toMatchObject({ result: null, hints: [] });
});

test("a wake to an expired subscription is skipped and ends it; after expiry none is queued", async () => {
  const assistant = await dotsAssistant();
  await subscribe(assistant.id);
  const [channel] = await subscriptionsOf(assistant.id);
  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "First");
  await expire(channel!.id);

  const [claimed] = await claimWakes(f.db);
  expect(await loadWake(f.db, claimed!)).toBeNull();
  expect(await channelOf(f, channel!.id)).toMatchObject({ endedReason: "expired" });

  await finishWake(f.db, claimed!, "skipped");
  await f.messaging("alice").sendMessage(dm.id, "Second");
  expect(await wakesOf(f)).toEqual([]);
});

test("410 ends a subscription; 413 drops only that wake", async () => {
  const assistant = await dotsAssistant();
  await subscribe(assistant.id);
  const [channel] = await subscriptionsOf(assistant.id);
  const dm = await assistantDm(f, assistant);

  await f.messaging("alice").sendMessage(dm.id, "Too large for the receiver");
  const [tooLarge] = await claimWakes(f.db);
  // wakeOutcomeOf(413) is "rejected": the wake goes, the subscription stays.
  await finishWake(f.db, tooLarge!, "rejected");
  expect(await wakesOf(f)).toEqual([]);
  expect(await channelOf(f, channel!.id)).toMatchObject({ endedAt: null, lastStatus: "rejected" });

  await f.messaging("alice").sendMessage(dm.id, "Gone");
  const [gone] = await claimWakes(f.db);
  await finishWake(f.db, gone!, "gone");
  expect(await channelOf(f, channel!.id)).toMatchObject({ endedReason: "gone" });
});

test("turning the assistant off or disconnecting it ends its subscriptions", async () => {
  const assistants = assistantSettings(f.db, "alice", f.orgA);
  const off = await dotsAssistant();
  await subscribe(off.id);
  await assistants.update({ id: off.id, enabled: false });
  expect(await subscriptionsOf(off.id)).toMatchObject([{ endedReason: "revoked" }]);

  const disconnected = await dotsAssistant("Disconnected Dots");
  await subscribe(disconnected.id);
  await disconnectExternalOAuth(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    assistantId: disconnected.id,
  });
  expect(await subscriptionsOf(disconnected.id)).toMatchObject([{ endedReason: "revoked" }]);
  expect(await eventSubscriptionState(f.db, disconnected.id)).toEqual({
    active: 0,
    refreshBefore: null,
  });
});

test("the settings and configure_receiving show the live count and the soonest expiry", async () => {
  const assistant = await dotsAssistant();
  const soonest = new Date(Date.now() + 10 * 60_000);
  await subscribe(assistant.id, hook(1), { expiresAt: inAnHour() });
  await subscribe(assistant.id, hook(2), { expiresAt: soonest });
  await subscribe(assistant.id, hook(3));
  const [expired] = (await subscriptionsOf(assistant.id)).filter((row) => row.url === hook(3));
  await expire(expired!.id);

  const expected = { active: 2, refreshBefore: soonest.toISOString() };
  expect(await eventSubscriptionState(f.db, assistant.id)).toEqual(expected);
  const [listed] = await assistantSettings(f.db, "alice", f.orgA).list();
  expect(listed!.connection.eventSubscriptions).toEqual(expected);
});
