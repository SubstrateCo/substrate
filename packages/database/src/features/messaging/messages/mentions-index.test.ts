import { RepositoryContext } from "../../../core/repository-context";
import { workspaceContext } from "../../../core/session/workspace";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze } from "../../../testing/plans";
import { recordQueries } from "../../../testing/queries";
import { recordFollowing } from "../record-following";
import { messagingMessages } from "../schema";
import { createMessagingRepository } from "../service";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

async function storedMentions(messageId: string) {
  const [row] = await f.db
    .select({ mentionedActorIds: messagingMessages.mentionedActorIds })
    .from(messagingMessages)
    .where(eq(messagingMessages.id, messageId));
  return [...row!.mentionedActorIds].sort();
}

test("mentioned_actor_ids extracts normalized person mentions and updates on edit and delete", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "Mentions" });
  await f.messaging("bob").joinConversation(channel.id);
  const project = await f.forActor(f.alice).projects.create({ name: "Roadmap" });
  const task = await f
    .forActor(f.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Audit" });

  // Normal plain text message -> empty array; API view must not leak mentionedActorIds.
  const plain = await alice.sendMessage(channel.id, "Plain text update");
  expect(await storedMentions(plain.id)).toEqual([]);
  expect("mentionedActorIds" in plain).toBe(false);

  // Non-person references -> empty array.
  const nonPerson = await alice.sendMessage(
    channel.id,
    `See @[task:${task.entityId}] in @[project:${project.entityId}]`,
  );
  expect(await storedMentions(nonPerson.id)).toEqual([]);

  // Single mention -> [bob].
  const single = await alice.sendMessage(channel.id, `Hello @[person:${f.bob}]`);
  expect(await storedMentions(single.id)).toEqual([f.bob]);

  // Multiple, duplicate, mixed-case mentions alongside non-person references -> deduplicated lowercase UUIDs.
  const multi = await alice.sendMessage(
    channel.id,
    `@[PERSON:${f.bob.toUpperCase()}] @[Person:${f.bob}] @[person:${f.alice.toUpperCase()}] check @[task:${task.entityId}]`,
  );
  expect(await storedMentions(multi.id)).toEqual([f.alice, f.bob].sort());

  // Edit changes mentioned actors.
  await alice.editMessage(single.id, `Actually @[person:${f.alice}]`);
  expect(await storedMentions(single.id)).toEqual([f.alice]);

  // Edit removes mentions -> empty array.
  await alice.editMessage(single.id, "No mentions now");
  expect(await storedMentions(single.id)).toEqual([]);

  // Delete clears body and mentioned_actor_ids.
  await alice.deleteMessage(multi.id);
  expect(await storedMentions(multi.id)).toEqual([]);

  // Listed message views must not leak mentionedActorIds.
  const listed = await alice.listMessages(channel.id);
  for (const message of listed) expect("mentionedActorIds" in message).toBe(false);
});

test("unreadCounts, threadFollowing, and recordFollowing use mentioned_actor_ids without strpos(lower(body), ...)", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");

  // Channel with a thread where Bob is mentioned.
  const channel = await alice.createConversation({ kind: "channel", name: "Mentions Plan" });
  await bob.joinConversation(channel.id);
  const root = await alice.sendMessage(channel.id, "Thread root");
  await alice.sendMessage(channel.id, `Hey @[PERSON:${f.bob.toUpperCase()}] take a look`, root.id);
  await alice.sendMessage(channel.id, "Follow-up reply", root.id);

  // Task discussion where Bob is mentioned (view-only access so Bob is not creator/assignee/member).
  const aliceRepos = f.forActor(f.alice);
  const project = await aliceRepos.projects.create({ name: "Launch" });
  await aliceRepos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const task = await aliceRepos.tasks.create({
    projectEntityId: project.entityId,
    title: "Verify mentions",
  });
  const discussionId = await aliceRepos.tasks.ensureDiscussion(task.entityId);
  await alice.sendMessage(discussionId, `@[person:${f.bob}] please review this task`);

  await f.db.execute(
    sql`ANALYZE messaging_conversations, messaging_participants, messaging_messages, messaging_read_positions, messaging_thread_read_positions, messaging_thread_followers`,
  );

  const bobScope = { userId: "bob", organizationId: f.orgA };
  const resolved = await workspaceContext(f.db, bobScope);

  // 1. unreadCounts
  const unreadRecorded = recordQueries();
  const unreadCounts = await createMessagingRepository(
    unreadRecorded.db,
    bobScope,
    resolved,
  ).unreadCounts();
  expect(unreadCounts).toEqual([
    expect.objectContaining({
      conversationId: channel.id,
      unreadCount: 3,
      mentionCount: 1,
    }),
  ]);
  expect(unreadRecorded.queries.length).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < unreadRecorded.queries.length; i++) {
    const query = unreadRecorded.queries[i]!;
    expect(query.toLowerCase()).not.toContain("strpos");
    expect(query).toContain("mentioned_actor_ids");
    const plan = await explainAnalyze(query, unreadRecorded.parameters[i]!);
    expect(JSON.stringify(plan).toLowerCase()).not.toContain("strpos");
  }

  // 2. threadFollowing
  const threadRecorded = recordQueries();
  const threadState = await createMessagingRepository(
    threadRecorded.db,
    bobScope,
    resolved,
  ).threadFollowing(channel.id, root.id);
  expect(threadState).toEqual({ following: true, explicit: false });
  const threadQueryIndex = threadRecorded.queries.findIndex((q) =>
    q.includes("mentioned_actor_ids"),
  );
  expect(threadQueryIndex).toBeGreaterThanOrEqual(0);
  expect(threadRecorded.queries[threadQueryIndex]!.toLowerCase()).not.toContain("strpos");
  const threadPlan = await explainAnalyze(
    threadRecorded.queries[threadQueryIndex]!,
    threadRecorded.parameters[threadQueryIndex]!,
  );
  expect(JSON.stringify(threadPlan).toLowerCase()).not.toContain("strpos");

  // 3. recordFollowing
  const recordRecorded = recordQueries();
  const recordState = await recordFollowing(
    new RepositoryContext(recordRecorded.db, resolved.context.scope),
    bobScope,
    task.entityId,
  );
  expect(recordState).toEqual({ following: true, explicit: false });
  const recordQueryIndex = recordRecorded.queries.findIndex((q) =>
    q.includes("mentioned_actor_ids"),
  );
  expect(recordQueryIndex).toBeGreaterThanOrEqual(0);
  expect(recordRecorded.queries[recordQueryIndex]!.toLowerCase()).not.toContain("strpos");
  const recordPlan = await explainAnalyze(
    recordRecorded.queries[recordQueryIndex]!,
    recordRecorded.parameters[recordQueryIndex]!,
  );
  expect(JSON.stringify(recordPlan).toLowerCase()).not.toContain("strpos");
});
