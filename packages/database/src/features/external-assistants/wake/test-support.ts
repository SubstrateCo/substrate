import type { DatabaseExecutor } from "../../../core/executor";
import { userAgents } from "../../../schema";
import type { setupDatabase } from "../../../testing/database/database";
import { externalAssistant } from "../inbox/test-support";
import { claimWakes as claimBatch } from "./deliveries";
import { externalWakeChannels, externalWakeDeliveries } from "./wake.schema";
import { asc, eq } from "drizzle-orm";

type Fixture = ReturnType<typeof setupDatabase>;

export async function claimWakes(db: DatabaseExecutor) {
  return (await claimBatch(db)).claimed;
}

/** Alice's enabled Grok assistant: a provider that takes a webhook. */
export async function grokAssistant(f: Fixture, name = "Grok") {
  const assistant = await externalAssistant(f, "alice", name);
  await f.db
    .update(userAgents)
    .set({ provider: "grok_bot" })
    .where(eq(userAgents.id, assistant.id));
  return { ...assistant, identity: { ...assistant.identity, provider: "grok_bot" as const } };
}

/** A live webhook of the assistant. The secret is an opaque sealed value, as the server stores. */
export async function webhookChannel(
  f: Fixture,
  assistantId: string,
  values: Partial<typeof externalWakeChannels.$inferInsert> = {},
) {
  const [channel] = await f.db
    .insert(externalWakeChannels)
    .values({
      assistantId,
      kind: "webhook",
      url: "https://hooks.example.com/routine",
      secretCiphertext: "$ba$1$sealed",
      ...values,
    })
    .returning();
  return channel!;
}

export function channelOf(f: Fixture, id: string) {
  return f.db
    .select()
    .from(externalWakeChannels)
    .where(eq(externalWakeChannels.id, id))
    .then(([row]) => row!);
}

export function wakesOf(f: Fixture) {
  return f.db.select().from(externalWakeDeliveries).orderBy(asc(externalWakeDeliveries.id));
}
