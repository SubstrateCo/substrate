import { ValidationError } from "../../errors";
import { messageEntityReferences, messagingConversations } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("human creation binds the selected reply's root atomically and keeps it through edits and retries", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Bugs" });
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "bugs" });
  const root = await chat.sendMessage(channel.id, "Shipping form bug");
  const reply = await chat.sendMessage(channel.id, "Only with spaces in the postal code", root.id);
  const input = {
    requestId: crypto.randomUUID(),
    projectEntityId: project.entityId,
    messageId: reply.id,
    title: "Fix postal code",
    useSourceThreadAsDiscussion: true,
  };
  const task = await f.context().createTaskFromMessage(input);
  expect(await f.context().createTaskFromMessage(input)).toEqual(task);
  const session = await f.forSession("alice");
  expect((await session.context.openDiscussion(task.entityId)).result).toMatchObject({
    kind: "thread",
    conversationId: channel.id,
    threadId: root.id,
  });
  await f.forActor(f.alice).tasks.update(task.entityId, { title: "Fix postal code parsing" });
  expect(await session.context.findDiscussion(task.entityId)).toMatchObject({ threadId: root.id });
  const refs = await f.db
    .select()
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, task.entityId));
  expect(
    refs.map((ref) => [ref.purpose, ref.messageId]).toSorted((a, b) => a[0]!.localeCompare(b[0]!)),
  ).toEqual([
    ["discussion", root.id],
    ["source", reply.id],
  ]);
  expect(
    await f.db
      .select()
      .from(messagingConversations)
      .where(eq(messagingConversations.subjectEntityId, task.entityId)),
  ).toEqual([]);
  const destination = await chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await chat.moveThread(root.id, destination.id);
  expect(await session.context.findDiscussion(task.entityId)).toMatchObject({
    conversationId: destination.id,
    threadId: root.id,
  });
  const target = await chat.sendMessage(destination.id, "Another topic");
  expect(await rejection(chat.moveThread(root.id, destination.id, target.id))).toBeInstanceOf(
    ValidationError,
  );
  expect(await session.context.findDiscussion(task.entityId)).toMatchObject({ threadId: root.id });
});

test("an invalid human discussion source rolls back the task, provenance and creation request", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Bugs" });
  const chat = f.messaging("alice");
  const dm = await chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const message = await chat.sendMessage(dm.id, "Personal request");
  expect(
    await rejection(
      f.context().createTaskFromMessage({
        requestId: crypto.randomUUID(),
        projectEntityId: project.entityId,
        messageId: message.id,
        title: "Must roll back",
        useSourceThreadAsDiscussion: true,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.forActor(f.alice).tasks.list(project.entityId)).toEqual([]);
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
});
