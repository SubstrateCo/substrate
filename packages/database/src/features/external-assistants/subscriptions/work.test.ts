import { RepositoryContext } from "../../../core/repository-context";
import { conversationSubscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { recordActivities } from "../../activity/activity";
import { createMessagingService } from "../../messaging/service";
import { subscribedAssistant } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();

/** Statements of their own that read external subscriptions. The probes are parts of others. */
const candidateReads = (queries: string[]) =>
  queries.filter((query) => query.includes('from "external_subscriptions"'));
const itemWrites = (queries: string[]) =>
  queries.filter((query) => query.includes('"external_inbox_items"'));

test("an activity write costs nothing more without an external subscription, and two statements with a match", async () => {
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
  // The insert's probe finds no external subscription on this record: no statement is added.
  const unwatched = await write(x.task.entityId);
  expect(unwatched.length).toBe(before.length);
  expect(candidateReads(unwatched)).toEqual([]);
  expect(itemWrites(unwatched)).toEqual([]);
  // A match reads the candidates once and writes once; a second change joins the open item.
  for (const round of [1, 2]) {
    const matched = await write(watched.entityId);
    expect(matched.length).toBe(before.length + 2);
    expect(candidateReads(matched)).toHaveLength(1);
    expect(itemWrites(matched)).toHaveLength(1);
    expect((await x.items()).map((item) => item.sourceRef.activityIds?.length)).toEqual([round]);
  }
});

test("a channel message costs nothing more without an external subscription, three statements with one", async () => {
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
  // The agents' candidate read, which finds none; the assistants' read; the item write.
  const heard = await send(watched.id);
  expect(heard.length).toBe(unheard.length + 3);
  expect(candidateReads(heard)).toHaveLength(1);
  expect(itemWrites(heard)).toHaveLength(1);
  expect(await x.items()).toHaveLength(1);
});

test("an agent's conversation subscription reads no external subscription", async () => {
  const x = await conversationSubscriptionFixture(f);
  await x.subscribeTo();
  const recorded = recordQueries();
  await createMessagingService(recorded.db, {
    userId: "bob",
    organizationId: f.orgA,
  }).sendMessage(x.channel.id, "Hello");
  // The agents' read carries the external probe as a column.
  expect(candidateReads(recorded.queries)).toEqual([]);
  expect(itemWrites(recorded.queries)).toEqual([]);
  expect(await x.items()).toHaveLength(1);
});
