import {
  objectExtensionSchemas,
  objectExtensionValues,
} from "../../core/objects/extensions/schema";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { AccessDeniedError } from "../../errors";
import { entityActivity, messageEntityReferences, messagingMessages } from "../../schema";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { copyWorkspaceTables } from "./copy";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

function copyWorkspace() {
  return f.db.transaction((tx) => copyWorkspaceTables(tx, f.orgA), {
    isolationLevel: "repeatable read",
  });
}

async function history() {
  const refs = messageEntityReferences;
  return {
    references: await f.db.select().from(refs).orderBy(refs.messageId, refs.entityId, refs.purpose),
    messages: await f.db.select().from(messagingMessages).orderBy(messagingMessages.id),
    activity: await f.db.select().from(entityActivity).orderBy(entityActivity.id),
  };
}

// Recreate the pre-cutover storage layout for records made by the current workflows.
// Only domain rows move. The shared identities and message history stay in place.
async function stageLegacyRows(organizationId: string) {
  const schema = sql.identifier(workspaceSchemaName({ organizationId }));
  await f.db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO public.projects (organization_id, entity_id)
      SELECT organization_id, entity_id FROM ${schema}.projects
    `);
    await tx.execute(sql`
      INSERT INTO public.tasks (organization_id, entity_id, project_entity_id, status, source_thread_discussion)
      SELECT organization_id, entity_id, project_entity_id, status, source_thread_discussion
      FROM ${schema}.tasks
    `);
    await tx.execute(sql`DELETE FROM ${schema}.tasks`);
    await tx.execute(sql`DELETE FROM ${schema}.projects`);
  });
}

async function seed() {
  const { repos, project, chat, conversation, root, reply } = await contextConversation(f);
  await chat.addMembers(conversation.id, ["bob@example.com"]);
  const grant = { entityId: project.entityId, actorEntityId: f.bob };
  await repos.permissions.grant({ ...grant, level: "view" });
  const task = await f.context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    projectEntityId: project.entityId,
    title: "Review launch",
    status: "in_review",
    messageId: reply.id,
    useSourceThreadAsDiscussion: true,
  });
  const mention = await chat.sendMessage(
    conversation.id,
    `@[project:${project.entityId}] @[task:${task.entityId}]`,
  );
  await f.context().attach(mention.id, task.entityId);
  await f.context().attach(root.id, project.entityId);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  await f.context().attach(reply.id, contact.entityId);

  const other = await f.forActor(f.outsider, f.orgB).projects.create({ name: "Other launch" });
  const outside = f.messaging("outsider", f.orgB);
  const channel = await outside.createConversation({ kind: "channel", name: "Other workspace" });
  const message = await outside.sendMessage(channel.id, "Separate request");
  await f.context("outsider", f.orgB).attach(message.id, other.entityId);

  const before = await history();
  expect(before.references.map((ref) => [ref.messageId, ref.entityId, ref.purpose])).toEqual(
    expect.arrayContaining([
      [reply.id, task.entityId, "source"],
      [root.id, task.entityId, "discussion"],
      [mention.id, task.entityId, "mention"],
      [mention.id, task.entityId, "association"],
      [mention.id, project.entityId, "mention"],
      [root.id, project.entityId, "association"],
      [reply.id, contact.entityId, "association"],
      [message.id, other.entityId, "association"],
    ]),
  );
  expect(before.activity).toContainEqual(
    expect.objectContaining({
      entityId: task.entityId,
      action: "created_from_message",
      actorEntityId: f.alice,
      conversationId: conversation.id,
      messageId: reply.id,
    }),
  );
  await stageLegacyRows(f.orgA);
  await stageLegacyRows(f.orgB);
  expect(await history()).toEqual(before);
  return { before, project, task, conversation, root, reply, mention, contact, other, grant };
}

test("copy and retry preserve message history, navigation and current access", async () => {
  const { before, project, task, conversation, root, reply, mention, contact, other, grant } =
    await seed();
  expect(await copyWorkspace()).toEqual({ projects: 1, tasks: 1 });
  expect(await history()).toEqual(before);
  expect(await copyWorkspace()).toEqual({ projects: 0, tasks: 0 });
  expect(await history()).toEqual(before);
  expect([...(await f.db.execute(sql`SELECT entity_id FROM public.projects`))]).toEqual([
    { entity_id: other.entityId },
  ]);
  expect(await f.db.execute(sql`SELECT FROM public.tasks`)).toHaveLength(0);
  const schema = sql.identifier(workspaceSchemaName({ organizationId: f.orgA }));
  const copied = await f.db.execute(sql`
    SELECT entity_id, project_entity_id, status, source_thread_discussion FROM ${schema}.tasks
  `);
  expect([...copied]).toEqual([
    {
      entity_id: task.entityId,
      project_entity_id: project.entityId,
      status: "in_review",
      source_thread_discussion: true,
    },
  ]);

  const bob = f.forActor(f.bob);
  const { context } = await f.forSession("bob");
  const page = () => context.messagePage([root.id, reply.id, mention.id]);
  const [discussion, source, mentions] = await page();
  expect(discussion!.links).toContainEqual(
    expect.objectContaining({
      entityId: project.entityId,
      title: project.name,
      purpose: "association",
    }),
  );
  expect(source!.links).toContainEqual(
    expect.objectContaining({
      entityId: task.entityId,
      purpose: "source",
      title: task.title,
      status: "in_review",
      statusName: "In review",
      location: project.entityId,
      locationTitle: project.name,
    }),
  );
  expect(
    mentions!.links
      .filter((link) => link.entityId === task.entityId)
      .map((link) => link.purpose)
      .sort(),
  ).toEqual(["association", "mention"]);
  expect(await bob.entities.get(project.entityId)).toMatchObject({
    entityType: "project",
    title: project.name,
  });
  expect(await bob.entities.get(task.entityId)).toMatchObject({
    entityType: "task",
    accessEntityId: project.entityId,
    title: task.title,
  });
  expect(await bob.projects.get(project.entityId)).toMatchObject({
    entityId: project.entityId,
    name: project.name,
  });
  expect(await bob.tasks.get(task.entityId)).toMatchObject({
    entityId: task.entityId,
    projectEntityId: project.entityId,
    title: task.title,
    status: "in_review",
    sourceThreadDiscussion: true,
  });
  expect((await context.openDiscussion(task.entityId)).result).toEqual({
    kind: "thread",
    conversationId: conversation.id,
    threadId: root.id,
    unavailable: false,
  });
  const backlinks = (await context.related(task.entityId)).messages!.items;
  const origin = backlinks.find((item) => item.purpose === "source")!;
  expect(origin).toMatchObject({
    conversationId: conversation.id,
    messageId: reply.id,
    threadId: root.id,
  });
  expect(await context.messageTarget(origin.conversationId, origin.messageId)).toMatchObject({
    root: { id: root.id },
    message: { id: reply.id },
  });
  expect(backlinks).toContainEqual(
    expect.objectContaining({ messageId: root.id, purpose: "discussion" }),
  );
  const projectMessages = (await context.related(project.entityId)).messages!.items;
  expect(projectMessages).toContainEqual(
    expect.objectContaining({ messageId: root.id, purpose: "association" }),
  );
  expect(projectMessages).toContainEqual(
    expect.objectContaining({ messageId: reply.id, threadId: root.id, purpose: "source" }),
  );

  await f.forActor(f.alice).permissions.revoke(grant);
  const revoked = await page();
  expect(revoked.flatMap((row) => row.links)).toMatchObject([
    { entityId: contact.entityId, title: contact.displayName },
  ]);
  const revokedPage = JSON.stringify(revoked);
  expect(revokedPage).not.toContain(project.name);
  expect(revokedPage).not.toContain(task.title);
  expect(await rejection(bob.entities.get(project.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(bob.entities.get(task.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(bob.projects.get(project.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(bob.tasks.get(task.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(context.openDiscussion(task.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(context.related(task.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("losing channel access hides the migrated thread while the task remains readable", async () => {
  const { task, conversation, root, reply } = await seed();
  await copyWorkspace();
  const { context } = await f.forSession("bob");
  expect(await context.findDiscussion(task.entityId)).toMatchObject({
    conversationId: conversation.id,
    threadId: root.id,
  });
  await f.messaging("bob").leaveConversation(conversation.id);
  expect(await f.forActor(f.bob).tasks.get(task.entityId)).toMatchObject({
    title: task.title,
    sourceThreadDiscussion: true,
  });
  expect(await context.findDiscussion(task.entityId)).toEqual({
    kind: "thread",
    conversationId: null,
    threadId: null,
    unavailable: true,
  });
  expect(await rejection(context.openDiscussion(task.entityId))).toBeInstanceOf(AccessDeniedError);
  expect((await context.related(task.entityId)).messages!.items).toEqual([]);
  expect(await rejection(context.messageTarget(conversation.id, reply.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("failed task verification leaves legacy message references and provenance intact", async () => {
  const { before, project, task } = await seed();
  const scope = { organizationId: f.orgA, objectKey: "task" as const };
  await f.db.insert(objectExtensionSchemas).values(scope).onConflictDoNothing();
  const values = { [crypto.randomUUID()]: 1 };
  await f.db
    .insert(objectExtensionValues)
    .values({ ...scope, entityId: task.entityId, values })
    .onConflictDoUpdate({ target: objectExtensionValues.entityId, set: { values } });
  expect((await rejection(copyWorkspace())).message).toContain("task copy mismatch");
  expect(await history()).toEqual(before);
  expect([
    ...(await f.db.execute(sql`
    SELECT entity_id, project_entity_id, source_thread_discussion FROM public.tasks
  `)),
  ]).toEqual([
    {
      entity_id: task.entityId,
      project_entity_id: project.entityId,
      source_thread_discussion: true,
    },
  ]);
});
