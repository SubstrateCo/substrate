import { RepositoryContext } from "../../../core/repository-context";
import { conversationSubscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { recordActivities } from "../../activity/activity";
import { createMessagingService } from "../../messaging/service";
import { joinConversation } from "../inbox/test-support";
import { subscribedAssistant } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();

/** Statements of their own that read subscriptions. The probes are parts of others. */
const candidateReads = (queries: string[]) =>
  queries.filter(
    (query) => query.startsWith("select") && query.includes('from "agent_subscriptions"'),
  );
const itemWrites = (queries: string[]) =>
  queries.filter((query) => query.includes('"external_inbox_items"'));

test("an activity write costs nothing more without a subscription, five statements with an assistant's match", async () => {
  const x = await subscribedAssistant(f);
  const watched = await x.alice.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Watched",
  });
  const write = async (entityId: string) => {
    const tracked = recordQueries();
    const ctx = new RepositoryContext(tracked.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    await recordActivities(ctx, [{ entityId, action: "title_changed" }]);
    return tracked.queries;
  };
  const before = await write(x.task.entityId);
  await x.subscribe({ scope: "record", recordId: watched.entityId });
  // The insert's probe finds no subscription on this record: no statement is added.
  const unwatched = await write(x.task.entityId);
  expect(unwatched.length).toBe(before.length);
  expect(candidateReads(unwatched)).toEqual([]);
  expect(itemWrites(unwatched)).toEqual([]);
  // A match costs what an agent's does up to the branch: the candidates, the writer and the
  // owner's readability. Then one event receipt and one item write; a second change joins the open item.
  for (const round of [1, 2]) {
    const matched = await write(watched.entityId);
    expect(matched.length).toBe(before.length + 5);
    expect(candidateReads(matched)).toHaveLength(1);
    expect(itemWrites(matched)).toHaveLength(1);
    expect((await x.items()).map((item) => item.sourceRef.activityIds?.length)).toEqual([round]);
  }
});

test("a channel message costs nothing more without a subscription, four statements with an assistant's", async () => {
  const x = await subscribedAssistant(f);
  const channel = (name: string) =>
    f.messaging("alice").createConversation({ kind: "channel", name, emails: ["bob@example.com"] });
  const quiet = await channel("quiet");
  const watched = await channel("watched");
  await x.subscribe({ scope: "conversation", conversationId: watched.id });
  const send = async (conversationId: string) => {
    const recorded = recordQueries();
    await createMessagingService(recorded.db, {
      userId: "bob",
      organizationId: f.orgA,
    }).sendMessage(conversationId, "Hello");
    return recorded.queries;
  };
  const unheard = await send(quiet.id);
  expect(candidateReads(unheard)).toEqual([]);
  expect(itemWrites(unheard)).toEqual([]);
  // The candidate read, the owner's visibility of the conversation, the event receipt and the item write.
  const heard = await send(watched.id);
  expect(heard.length).toBe(unheard.length + 4);
  expect(candidateReads(heard)).toHaveLength(1);
  expect(itemWrites(heard)).toHaveLength(1);
  expect(await x.items()).toHaveLength(1);
});

test("an agent and an assistant on the same conversation share one candidate read", async () => {
  const x = await conversationSubscriptionFixture(f);
  await x.subscribeTo();
  const a = await subscribedAssistant(f);
  await joinConversation(f, x.channel.id, a.assistant);
  await a.subscribe({ scope: "conversation", conversationId: x.channel.id });
  const recorded = recordQueries();
  await createMessagingService(recorded.db, {
    userId: "bob",
    organizationId: f.orgA,
  }).sendMessage(x.channel.id, "Hello");
  expect(candidateReads(recorded.queries)).toHaveLength(1);
  expect(itemWrites(recorded.queries)).toHaveLength(1);
  expect(await x.items()).toHaveLength(1);
  expect(await a.items()).toHaveLength(1);
});
