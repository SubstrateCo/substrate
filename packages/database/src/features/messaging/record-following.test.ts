import { realtimeKeys } from "@substrate/contracts/realtime";

import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { createRepositories } from "../../repositories";
import { member, user } from "../../schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { notifications } from "../notifications/schema";
import { messagingParticipants } from "./schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function addPerson(id: string) {
  await f.db.insert(user).values({ id, name: id, email: `${id}@example.com` });
  await f.db.insert(member).values({ id: `${id}-a`, userId: id, organizationId: f.orgA });
  await f.verifyEmails();
  return (await ensureHumanActor(f.db, { userId: id, organizationId: f.orgA })).entityId;
}

const context = async (userId: string) => (await f.forSession(userId)).context;
const state = async (userId: string, entityId: string) =>
  (await context(userId)).recordFollowing(entityId);
const follow = async (userId: string, entityId: string, following: boolean) =>
  (await context(userId)).followRecord(entityId, following);

const noticesOf = async (messageId: string) =>
  (await f.db.select().from(notifications).where(eq(notifications.messageId, messageId)))
    .map((row) => `${row.recipientActorEntityId}:${row.kind}`)
    .sort();

async function sharedTask(level: "view" | "comment" = "comment") {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  await alice.permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  return { alice, project, task };
}

test("an assignee who unfollows a task gets no comments, but still gets mentions and assignments", async () => {
  const { alice, task } = await sharedTask();
  const unfollowed = await follow("bob", task.entityId, false);
  expect(unfollowed.result).toEqual({ following: false, explicit: true });
  expect(unfollowed.hints).toContainEqual({
    audience: realtimeKeys.user("bob"),
    domain: "notification-preferences",
  });
  expect(unfollowed.hints).toContainEqual(
    expect.objectContaining({
      audience: realtimeKeys.actor(f.orgA, f.bob),
      domain: "records",
      entityId: task.entityId,
      aspects: ["discussion"],
    }),
  );
  const id = await alice.tasks.ensureDiscussion(task.entityId);
  await alice.tasks.update(task.entityId, { assigneeActorEntityId: f.bob });
  expect(
    (await f.db.select().from(notifications)).map(
      (row) => `${row.recipientActorEntityId}:${row.kind}`,
    ),
  ).toEqual([`${f.bob}:assignment`]);
  const comment = await f.messaging("alice").sendMessage(id, "Status?");
  expect(await noticesOf(comment.id)).toEqual([]);
  const mention = await f.messaging("alice").sendMessage(id, `@[person:${f.bob}] status?`);
  expect(await noticesOf(mention.id)).toEqual([`${f.bob}:mention`]);
  await f.messaging("bob").sendMessage(id, "On it");
  const later = await f.messaging("alice").sendMessage(id, "Thanks");
  expect(await noticesOf(later.id)).toEqual([]);
  expect(await state("bob", task.entityId)).toEqual({ following: false, explicit: true });
  expect(
    await f.db
      .select({ level: messagingParticipants.notificationLevel })
      .from(messagingParticipants)
      .where(
        and(
          eq(messagingParticipants.conversationId, id),
          eq(messagingParticipants.actorEntityId, f.bob),
        ),
      ),
  ).toEqual([{ level: "mentions" }]);
});

test("a reader with no part in a task follows it and gets its comments, first opening its discussion", async () => {
  const { task } = await sharedTask("view");
  expect(await state("bob", task.entityId)).toEqual({ following: false, explicit: false });
  expect((await follow("bob", task.entityId, true)).result).toEqual({
    following: true,
    explicit: true,
  });
  const id = (await (await context("bob")).findDiscussion(task.entityId)).conversationId!;
  const comment = await f.messaging("alice").sendMessage(id, "Started");
  expect(await noticesOf(comment.id)).toEqual([`${f.bob}:reply`]);
  expect(await state("bob", task.entityId)).toEqual({ following: true, explicit: true });
});

test("following a record needs view access to a discussable record, as a person in its workspace", async () => {
  const { alice, project, task } = await sharedTask();
  const hidden = await alice.projects.create({ name: "Private" });
  const secret = await alice.tasks.create({ projectEntityId: hidden.entityId, title: "Secret" });
  for (const entityId of [secret.entityId, project.entityId]) {
    expect(await rejection(state("bob", entityId))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(follow("bob", entityId, true))).toBeInstanceOf(AccessDeniedError);
  }
  expect(
    await rejection(
      (await f.forSession("outsider", f.orgB)).context.followRecord(task.entityId, true),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const agent = await ownedAgent(f);
  const asAgent = createRepositories(f.db).forSession({
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  });
  expect(await rejection((await asAgent).context.recordFollowing(task.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection((await asAgent).context.followRecord(task.entityId, true))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await f.db.select().from(messagingParticipants)).toEqual([]);
});

test("a task's follow state names exactly the people its comments notify", async () => {
  const carol = await addPerson("carol");
  const dave = await addPerson("dave");
  const { alice, project, task } = await sharedTask();
  for (const actorEntityId of [carol, dave])
    await alice.permissions.grant({ entityId: project.entityId, actorEntityId, level: "comment" });
  await alice.tasks.update(task.entityId, { assigneeActorEntityId: f.bob });
  const id = await alice.tasks.ensureDiscussion(task.entityId);
  await f.messaging("carol").sendMessage(id, `@[person:${dave}] can you check?`);
  const following = async () =>
    (
      await Promise.all(
        (
          [
            ["alice", f.alice],
            ["bob", f.bob],
            ["dave", dave],
          ] as const
        ).map(async ([userId, actorId]) =>
          (await state(userId, task.entityId)).following ? [actorId] : [],
        ),
      )
    )
      .flat()
      .sort();
  // Creator, assignee and the mentioned person; carol, the author below, commented.
  expect(await state("carol", task.entityId)).toEqual({ following: true, explicit: false });
  const comment = await f.messaging("carol").sendMessage(id, "Any news?");
  expect(await noticesOf(comment.id)).toEqual((await following()).map((id) => `${id}:reply`));
  expect(await following()).toEqual([f.alice, f.bob, dave].sort());
  await follow("dave", task.entityId, false);
  const next = await f.messaging("carol").sendMessage(id, "Still waiting");
  expect(await noticesOf(next.id)).toEqual((await following()).map((id) => `${id}:reply`));
  expect(await following()).toEqual([f.alice, f.bob].sort());
});

test("a contact, which has no responsible person, is followed by its creator, commenters and explicit followers", async () => {
  const carol = await addPerson("carol");
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const contact = await recordFixtures.contact(ctx);
  expect(await state("alice", contact.entityId)).toEqual({ following: true, explicit: false });
  expect(await state("carol", contact.entityId)).toEqual({ following: false, explicit: false });
  const id = (await (await context("bob")).findDiscussion(contact.entityId)).conversationId;
  expect(id).toBeNull();
  await follow("carol", contact.entityId, true);
  const discussion = (await (await context("bob")).findDiscussion(contact.entityId))
    .conversationId!;
  const comment = await f.messaging("bob").sendMessage(discussion, "Met them");
  expect(await noticesOf(comment.id)).toEqual([`${f.alice}:reply`, `${carol}:reply`].sort());
  expect(await state("bob", contact.entityId)).toEqual({ following: true, explicit: false });
});

test("following a record that the person already follows writes nothing and tells nobody", async () => {
  const { task } = await sharedTask();
  const first = await follow("bob", task.entityId, true);
  expect(first.hints.length).toBeGreaterThan(0);
  const again = await measureDatabaseWork(() => follow("bob", task.entityId, true));
  // Before: 10 statements and 2 hints, the record read twice.
  expect(again.result.result).toEqual({ following: true, explicit: true });
  expect(again.result.hints).toEqual([]);
  expect(again.statements).toBeLessThanOrEqual(7);
  // A change still writes and hints.
  const unfollowed = await follow("bob", task.entityId, false);
  expect(unfollowed.hints.length).toBeGreaterThan(0);
  expect(await state("bob", task.entityId)).toEqual({ following: false, explicit: true });
});
