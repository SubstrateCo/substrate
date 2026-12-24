import { setupDatabase } from "../../../testing/database/database";
import { applicationEvents } from "../../events";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("message listeners see one insert per request, real edits and the whole deleted thread", async () => {
  await f.verifyEmails();
  const chat = (await f.forSession("alice")).messaging;
  const channel = (await chat.createConversation({ kind: "channel", name: "events" })).result;
  const created: string[] = [];
  const edits: string[][] = [];
  const deleted: string[][] = [];
  const stop = [
    applicationEvents.on("message.created", async ({ after }) => {
      if (after.conversationId === channel.id) created.push(after.id);
    }),
    applicationEvents.on("message.updated", async ({ before, after }) => {
      if (after.conversationId === channel.id) edits.push([before.body, after.body]);
    }),
    applicationEvents.on("message.deleted", async (event) => {
      if (event.conversation.id === channel.id) deleted.push(event.deleted.map(({ id }) => id));
    }),
  ];
  try {
    const requestId = crypto.randomUUID();
    const root = (await chat.sendMessage(channel.id, "root", undefined, requestId)).result;
    await chat.sendMessage(channel.id, "root", undefined, requestId);
    const reply = (await chat.sendMessage(channel.id, "reply", root.id)).result;
    await chat.editMessage(root.id, "updated");
    await chat.editMessage(root.id, "updated");
    await chat.deleteMessage(root.id);
    expect(created).toEqual([root.id, reply.id]);
    expect(edits).toEqual([["root", "updated"]]);
    expect(deleted).toEqual([[root.id, reply.id]]);
  } finally {
    for (const dispose of stop) dispose();
  }
});
