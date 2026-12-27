import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { ValidationError } from "../../../errors";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { assistantSettings } from "../identity/test-support";
import { assistantDm, externalAssistant } from "../inbox/test-support";
import { externalReceivingTools } from "../receiving/receiving";
import { createWakeChannelRepository } from "./channels";
import { grokAssistant, wakesOf, webhookChannel } from "./test-support";
import { externalWakeChannels } from "./wake.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const url = "https://hooks.example.com/routine/abc";
const sealed = "$ba$1$cafebabe";

const channels = () => createWakeChannelRepository(f.db, "alice", f.orgA);
const settings = () => assistantSettings(f.db, "alice", f.orgA);
const listed = async (id: string) => (await settings().list()).find((row) => row.id === id)!;

test("the settings show the webhook's state, never its URL or its key", async () => {
  const grok = await grokAssistant(f);
  expect((await listed(grok.id)).connection.webhook).toBeNull();
  const saved = await commit(f.db, (tx) =>
    createWakeChannelRepository(tx, "alice", f.orgA).setWebhook(grok.id, {
      url,
      secretCiphertext: sealed,
    }),
  );
  expect(saved.hints).toEqual([{ audience: realtimeKeys.user("alice"), domain: "agents" }]);
  const assistant = await listed(grok.id);
  expect(assistant.connection.webhook).toEqual({
    status: "active",
    endedReason: null,
    verifiedAt: null,
    lastDeliveryAt: null,
    lastStatus: null,
  });
  const shown = JSON.stringify(await settings().list());
  expect(shown).not.toContain(url);
  expect(shown).not.toContain(sealed);
});

test("an ended webhook shows why, with its last outcome", async () => {
  const grok = await grokAssistant(f);
  const verifiedAt = new Date("2026-12-07T10:00:00.000Z");
  await webhookChannel(f, grok.id, {
    endedAt: new Date(),
    endedReason: "refused",
    lastStatus: "refused",
    verifiedAt,
    lastDeliveryAt: verifiedAt,
  });
  expect((await listed(grok.id)).connection.webhook).toEqual({
    status: "ended",
    endedReason: "refused",
    verifiedAt: verifiedAt.toISOString(),
    lastDeliveryAt: verifiedAt.toISOString(),
    lastStatus: "refused",
  });
});

test("an owned harness agent cannot be selected for webhook changes", async () => {
  const { agentId } = await ownedAgent(f);
  expect(
    (await rejection(channels().setWebhook(agentId, { url, secretCiphertext: sealed }))).name,
  ).toBe("AccessDeniedError");
  expect((await rejection(channels().removeWebhook(agentId))).name).toBe("AccessDeniedError");
});

test("a provider without webhooks is refused, and another owner's assistant is not found", async () => {
  const muse = await externalAssistant(f);
  expect(
    await rejection(channels().setWebhook(muse.id, { url, secretCiphertext: sealed })),
  ).toEqual(new ValidationError("Muse cannot receive webhooks."));
  const grok = await grokAssistant(f);
  const bob = createWakeChannelRepository(f.db, "bob", f.orgA);
  expect((await rejection(bob.setWebhook(grok.id, { url, secretCiphertext: sealed }))).name).toBe(
    "AccessDeniedError",
  );
});

test("replacing the webhook drops the old one and its waiting wakes; removing it leaves none", async () => {
  const grok = await grokAssistant(f);
  const old = await webhookChannel(f, grok.id);
  const dm = await assistantDm(f, grok);
  await f.messaging("alice").sendMessage(dm.id, "Draft the notes");
  expect(await wakesOf(f)).toHaveLength(1);
  await channels().setWebhook(grok.id, { url, secretCiphertext: sealed });
  const rows = await f.db
    .select()
    .from(externalWakeChannels)
    .where(eq(externalWakeChannels.assistantId, grok.id));
  expect(rows).toEqual([expect.objectContaining({ url, secretCiphertext: sealed })]);
  expect(rows[0]!.id).not.toBe(old.id);
  expect(await wakesOf(f)).toEqual([]);
  await channels().removeWebhook(grok.id);
  expect((await listed(grok.id)).connection.webhook).toBeNull();
});

test("configure_receiving reports the owner's webhook", async () => {
  const grok = await grokAssistant(f);
  const tools = externalReceivingTools(grok.identity, {
    signalBaseUrl: "https://api.example.test",
  });
  expect(await tools.configure(f.db, {})).toMatchObject({
    webhook: "missing",
    pollAfterSeconds: 60,
  });
  const channel = await webhookChannel(f, grok.id);
  const active = await tools.configure(f.db, {});
  expect(active).toMatchObject({ webhook: "active", pollAfterSeconds: 900 });
  expect(active.nextStep).toContain("webhook that wakes you");
  await f.db
    .update(externalWakeChannels)
    .set({ endedAt: new Date(), endedReason: "gone" })
    .where(eq(externalWakeChannels.id, channel.id));
  const ended = await tools.configure(f.db, {});
  expect(ended).toMatchObject({ webhook: "ended", pollAfterSeconds: 60 });
  expect(ended.nextStep).toContain("ask your owner to replace it");
});

test("removing the assistant deletes its webhook and the sealed key", async () => {
  const grok = await grokAssistant(f);
  await webhookChannel(f, grok.id);
  await settings().remove(grok.id);
  expect(
    await f.db
      .select()
      .from(externalWakeChannels)
      .where(eq(externalWakeChannels.assistantId, grok.id)),
  ).toEqual([]);
});
