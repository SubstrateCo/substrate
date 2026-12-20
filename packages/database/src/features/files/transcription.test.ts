import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ConflictError } from "../../errors";
import { createRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { rejection } from "../../testing/rejection";
import { messagingMessages } from "../messaging/schema";
import { messageAttachmentMetadata } from "./metadata";
import { messageAttachments } from "./schema";
import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.verifyEmails();
});
const scope = () => ({ userId: "alice", organizationId: f.orgA });
const repos = (userId = "alice", organizationId = f.orgA) =>
  createRepositories(f.db).forSession({ userId, organizationId });

async function audio() {
  const chat = createAcceptedMessagingService(f.db, scope());
  const conversation = await chat.createConversation({
    kind: "channel",
    name: "Voice notes",
    private: true,
  });
  const [file] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename: "note.webm",
      contentType: "audio/webm",
      size: 100,
      objectKey: crypto.randomUUID(),
      sha256: "a".repeat(64),
    })
    .returning();
  const message = await chat.sendMessage(conversation.id, "", undefined, undefined, [file!.id]);
  return {
    chat,
    message,
    input: {
      organizationId: f.orgA,
      conversationId: conversation.id,
      messageId: message.id,
      attachmentId: message.attachments[0]!.id,
      provider: "hex" as const,
      requestId: crypto.randomUUID(),
    },
  };
}

test("transcription is claimed once and saved under the audio without editing or sending a message", async () => {
  const { chat, message, input } = await audio();
  const files = (await repos()).files;
  const results = (
    await Promise.all([
      files.startTranscription(input),
      files.startTranscription({ ...input, requestId: crypto.randomUUID() }),
    ])
  ).map((committed) => committed.result);
  expect(results.filter((result) => result.started)).toHaveLength(1);
  const winner = results.find((result) => result.started)!;
  await files.finishTranscription({
    ...input,
    requestId: winner.transcription.id,
    text: "Move the review to Thursday.",
  });
  expect((await messageAttachmentMetadata(f.db, [message.id]))[0]!.transcription).toMatchObject({
    status: "completed",
    provider: "hex",
    text: "Move the review to Thursday.",
  });
  expect(
    (await chat.listMessages(input.conversationId))[0]!.attachments[0]!.transcription,
  ).toMatchObject({
    status: "completed",
    text: "Move the review to Thursday.",
  });
  const rows = await f.db.select().from(messagingMessages);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ body: "", editedAt: null });
  expect(
    (await files.startTranscription({ ...input, requestId: crypto.randomUUID() })).result.started,
  ).toBe(false);
  expect(
    await rejection(
      files.finishTranscription({ ...input, requestId: crypto.randomUUID(), text: "Overwrite" }),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("transcription denies other workspaces, non-readers, and a late result after source deletion", async () => {
  const { input } = await audio();
  const files = (await repos()).files;
  expect(
    await rejection((await repos("outsider", f.orgB)).files.startTranscription(input)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection((await repos("bob")).files.startTranscription(input))).toBeInstanceOf(
    AccessDeniedError,
  );
  await files.startTranscription(input);
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date() })
    .where(eq(messagingMessages.id, input.messageId));
  expect(
    await rejection(files.finishTranscription({ ...input, text: "Late text" })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a failed transcription can retry, and the old attempt cannot replace the retry", async () => {
  const { input } = await audio();
  const files = (await repos()).files;
  await files.startTranscription(input);
  await files.finishTranscription({ ...input, text: null });
  const retry = { ...input, requestId: crypto.randomUUID() };
  expect((await files.startTranscription(retry)).result.started).toBe(true);
  expect(
    await rejection(files.finishTranscription({ ...input, text: "Old result" })),
  ).toBeInstanceOf(ConflictError);
  await files.finishTranscription({ ...retry, text: "" });
  expect(
    (await messageAttachmentMetadata(f.db, [input.messageId]))[0]!.transcription,
  ).toMatchObject({ status: "completed", text: "" });
});

test("another reader cannot finish the owner's attempt, and a removed requester cannot publish a result", async () => {
  const { chat, input } = await audio();
  await chat.addMembers(input.conversationId, ["bob@example.com"]);
  const alice = (await repos()).files;
  const bob = (await repos("bob")).files;
  await alice.startTranscription(input);
  expect(
    await rejection(bob.finishTranscription({ ...input, text: "Someone else's result" })),
  ).toBeInstanceOf(ConflictError);
  await alice.finishTranscription({ ...input, text: null });
  const retry = { ...input, requestId: crypto.randomUUID() };
  expect((await bob.startTranscription(retry)).result.started).toBe(true);
  await createAcceptedMessagingService(f.db, {
    userId: "bob",
    organizationId: f.orgA,
  }).leaveConversation(input.conversationId);
  expect(
    await rejection(bob.finishTranscription({ ...retry, text: "Late result" })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an expired attempt can be replaced and cannot complete after its lease ends", async () => {
  const { input } = await audio();
  const files = (await repos()).files;
  const started = (await files.startTranscription(input)).result;
  await f.db
    .update(messageAttachments)
    .set({
      transcription: {
        ...started.transcription,
        requestedAt: new Date(Date.now() - 11 * 60_000).toISOString(),
      },
    })
    .where(eq(messageAttachments.id, input.attachmentId));
  expect(
    await rejection(files.finishTranscription({ ...input, text: "Expired result" })),
  ).toBeInstanceOf(ConflictError);
  const retry = { ...input, requestId: crypto.randomUUID() };
  expect((await files.startTranscription(retry)).result).toMatchObject({
    started: true,
    transcription: { id: retry.requestId },
  });
});
