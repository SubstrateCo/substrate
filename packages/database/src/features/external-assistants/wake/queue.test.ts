import { commit } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import { messagingMessages } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { recordActivities } from "../../activity/activity";
import { createExternalAssistantRepository } from "../identity/repository";
import { deliverMessageToExternal } from "../inbox/delivery";
import { assistantDm, inboxOf } from "../inbox/test-support";
import { subscribedAssistant } from "../subscriptions/test-support";
import { grokAssistant, wakesOf, webhookChannel } from "./test-support";
import { externalWakeDeliveries } from "./wake.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const owner = { userId: "alice", organizationId: f.orgA };

async function storedMessage(id: string) {
  const [row] = await f.db.select().from(messagingMessages).where(eq(messagingMessages.id, id));
  return row!;
}

/** A DM message the assistant has no item for yet: it was sent while the assistant was off. */
async function undelivered(name: string) {
  const assistant = await grokAssistant(f, name);
  const dm = await assistantDm(f, assistant);
  const settings = createExternalAssistantRepository(f.db, "alice", f.orgA);
  await settings.update({ id: assistant.id, enabled: false });
  const message = await f.messaging("alice").sendMessage(dm.id, "Draft the notes");
  await settings.update({ id: assistant.id, enabled: true });
  return { assistant, message: await storedMessage(message.id) };
}

test("an inbox write queues a wake in its own statement: with or without a channel, the same statements", async () => {
  const hooked = await undelivered("Hooked");
  const plain = await undelivered("Plain");
  const channel = await webhookChannel(f, hooked.assistant.id);
  await webhookChannel(f, plain.assistant.id, {
    endedAt: new Date(),
    endedReason: "refused",
  });
  const deliver = async (message: typeof hooked.message) => {
    const recorded = recordQueries();
    await deliverMessageToExternal(recorded.db, owner, message, "agent_dm");
    return recorded.queries;
  };
  // One read of the candidates, one insert of the item and its wake.
  expect(await deliver(hooked.message)).toHaveLength(2);
  // An ended channel, like none, queues nothing and costs nothing more.
  expect(await deliver(plain.message)).toHaveLength(2);
  const [item] = await inboxOf(f, hooked.assistant.id);
  expect(await wakesOf(f)).toEqual([
    expect.objectContaining({ channelId: channel.id, itemId: item!.id, attempts: 0 }),
  ]);
  expect(await inboxOf(f, plain.assistant.id)).toHaveLength(1);
});

test("the commit that queued a wake tells the server; one that queued none does not", async () => {
  const hooked = await undelivered("Hooked");
  const plain = await undelivered("Plain");
  await webhookChannel(f, hooked.assistant.id);
  const run = (message: typeof hooked.message) =>
    commit(f.db, (tx) => deliverMessageToExternal(tx, owner, message, "agent_dm"));
  expect((await run(hooked.message)).wakes).toBe(true);
  expect((await run(plain.message)).wakes).toBeUndefined();
  // The item exists now: delivering again queues nothing.
  expect((await run(hooked.message)).wakes).toBeUndefined();
  expect(await wakesOf(f)).toHaveLength(1);
});

test("a subscription item that collects more events keeps one waiting wake, and gets a new one once it was sent", async () => {
  const x = await subscribedAssistant(f);
  const channel = await webhookChannel(f, x.assistant.id);
  await x.subscribe({ scope: "record", recordId: x.task.entityId });
  const change = async () => {
    const recorded = recordQueries();
    await recordActivities(
      new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
      [{ entityId: x.task.entityId, action: "title_changed" }],
    );
    return recorded.queries.filter((query) => query.includes('"external_wake_deliveries"'));
  };
  // The wake rides in the subscription write: no statement of its own.
  expect(await change()).toHaveLength(1);
  await change();
  const [item] = await x.items();
  expect(item!.sourceRef.activityIds).toHaveLength(2);
  expect(await wakesOf(f)).toEqual([
    expect.objectContaining({ channelId: channel.id, itemId: item!.id }),
  ]);
  // The worker sent it and deleted the row: the item's next event wakes the assistant again.
  await f.db.delete(externalWakeDeliveries);
  await change();
  expect((await x.items()).map((row) => row.id)).toEqual([item!.id]);
  expect(await wakesOf(f)).toEqual([expect.objectContaining({ itemId: item!.id })]);
});
