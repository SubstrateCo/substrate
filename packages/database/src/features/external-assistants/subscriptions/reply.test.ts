import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import { ConflictError, ValidationError } from "../../../errors";
import { agentRequests, messagingMessages } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { asAssistant, inboxOf, joinConversation } from "../inbox/test-support";
import { callAs, subscribedAssistant } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const mention = (actorId: string) => `@[agent:${actorId}]`;

/** An assistant subscribed to a channel where Bob posted once, and its subscription item. */
async function channelItem() {
  const x = await subscribedAssistant(f);
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "launch", emails: ["bob@example.com"] });
  await joinConversation(f, channel.id, x.assistant);
  await x.subscribe({ scope: "conversation", conversationId: channel.id });
  const root = await f.messaging("bob").sendMessage(channel.id, "Status update");
  const [item] = await x.items();
  const posted = () =>
    f.db
      .select({ id: messagingMessages.id })
      .from(messagingMessages)
      .where(eq(messagingMessages.authorActorEntityId, x.assistant.actorId));
  const reply = (input: { expectedRevision?: number; requestId?: string }) =>
    callAs<ExternalToolOutput<"reply">>(f, x.assistant, "reply", {
      requestId: crypto.randomUUID(),
      itemId: item!.id,
      to: { conversationId: channel.id, threadId: root.id },
      body: "Noted",
      ...input,
    });
  return { ...x, channel, root, item: item!, posted, reply };
}

test("a reply to a subscription item without expectedRevision is refused and posts nothing", async () => {
  const x = await channelItem();
  const error = await rejection(x.reply({}));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe(
    "This item collects events. Pass expectedRevision from get_item_context, so that you do not miss an event.",
  );
  expect(await x.posted()).toEqual([]);
  expect(await x.items()).toEqual([expect.objectContaining({ state: "unhandled", revision: 1 })]);
});

test("an event that joins after the assistant read the item makes its reply fail and post nothing", async () => {
  const x = await channelItem();
  const read = await asAssistant(f, x.assistant).getItemContext(x.item.id);
  await f.messaging("bob").sendMessage(x.channel.id, "One more thing");
  const error = await rejection(x.reply({ expectedRevision: read.item.revision }));
  expect(error).toBeInstanceOf(ConflictError);
  expect(error.message).toBe(
    "New events joined this item (revision 2). Read it again with get_item_context, then reply.",
  );
  expect(await x.posted()).toEqual([]);
  const [item] = await x.items();
  expect(item).toMatchObject({ state: "unhandled", revision: 2 });
  expect(item!.sourceRef.messageIds).toHaveLength(2);
});

test("a reply with the current revision posts once and handles the item; a replay returns it", async () => {
  const x = await channelItem();
  const requestId = crypto.randomUUID();
  const replied = await x.reply({ expectedRevision: 1, requestId });
  expect(replied).toMatchObject({
    conversationId: x.channel.id,
    threadId: x.root.id,
    handledItemId: x.item.id,
  });
  expect(await x.items()).toEqual([expect.objectContaining({ state: "handled", revision: 2 })]);
  // The stored result comes back although the item moved to revision 2.
  expect(await x.reply({ expectedRevision: 1, requestId })).toEqual(replied);
  expect(await x.posted()).toEqual([{ id: replied.messageId }]);
  // Later events start a new item; the assistant's own reply was none of them.
  await f.messaging("bob").sendMessage(x.channel.id, "Next");
  expect((await x.items()).map((item) => item.state)).toEqual(["handled", "unhandled"]);
});

test("a question about a subscription keeps the item as its source and the reply as its anchor", async () => {
  const x = await channelItem();
  const posted = await asAssistant(f, x.assistant).reply({
    itemId: x.item.id,
    expectedRevision: x.item.revision,
    to: { conversationId: x.channel.id, threadId: x.root.id },
    body: "One question.",
    ask: { question: "Update the launch plan?" },
  });
  expect(posted.handledItemId).toBe(x.item.id);
  const [request] = await f.db.select().from(agentRequests);
  expect(request).toMatchObject({
    id: posted.questionId,
    sourceItemId: x.item.id,
    anchorMessageId: posted.messageId,
    ownerUserId: "alice",
  });
});

test("a mention item takes a reply without expectedRevision, and checks one when given", async () => {
  const x = await channelItem();
  await f.messaging("alice").sendMessage(x.channel.id, `${mention(x.assistant.actorId)} summarise`);
  const item = (await inboxOf(f, x.assistant.id)).find((row) => row.reason === "mention")!;
  const tools = asAssistant(f, x.assistant);
  const stale = await rejection(tools.reply({ itemId: item.id, expectedRevision: 5, body: "Hi" }));
  expect(stale).toBeInstanceOf(ConflictError);
  expect(await x.posted()).toEqual([]);
  expect(await tools.reply({ itemId: item.id, body: "Summary" })).toMatchObject({
    handledItemId: item.id,
  });
});

test("acknowledge_item on a subscription item fails when events joined since it was read", async () => {
  const x = await channelItem();
  await f.messaging("bob").sendMessage(x.channel.id, "Another");
  const tools = asAssistant(f, x.assistant);
  expect(
    await rejection(
      tools.acknowledge({ itemId: x.item.id, state: "handled", expectedRevision: 1 }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    (await tools.acknowledge({ itemId: x.item.id, state: "handled", expectedRevision: 2 })).item,
  ).toMatchObject({ state: "handled", revision: 3 });
});
