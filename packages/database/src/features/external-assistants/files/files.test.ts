import {
  externalStaticTools,
  type ExternalToolInput,
  type ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";
import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";

import type { DatabaseExecutor } from "../../../core/executor";
import { storageUsage } from "../../../core/storage/quota";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { fileUploads, messageAttachments, storedFiles } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import {
  executeExternalTool,
  type ExternalToolArguments,
  type ExternalToolResult,
} from "../execution/execution";
import { assistantDm, externalAssistant, inboxOf } from "../inbox/test-support";
import type { ExternalFileStorage, StoredUploadBytes } from "./files";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

/** Object storage as the server signs it, without network. */
const storage: ExternalFileStorage = {
  uploadTtlMs: 15 * 60_000,
  signUpload: async (key, contentType) => ({
    url: `https://storage.test/upload/${key}`,
    headers: { "Content-Type": contentType },
    expiresAt: new Date(Date.now() + 600_000),
  }),
  signDownload: async (key) => ({
    url: `https://storage.test/download/${key}`,
    expiresAt: new Date(Date.now() + 60_000),
  }),
};

async function call<T = ExternalToolResult>(
  assistant: Assistant,
  name: string,
  input: ExternalToolArguments,
  options: { completed?: StoredUploadBytes; db?: DatabaseExecutor } = {},
) {
  const { result } = await executeExternalTool(
    options.db ?? f.db,
    assistant.identity,
    { name, input },
    { serverUrl: "https://api.example.test", files: { ...storage, completed: options.completed } },
  );
  // SAFETY: each test names the tool whose output it reads.
  return result as T;
}

/** The assistant's newest item: its owner's latest direct message. */
async function dmItem(assistant: Assistant) {
  return (await inboxOf(f, assistant.id)).at(-1)!.id;
}

const declared = {
  fileName: "notes.csv",
  contentType: "text/csv",
  byteSize: 12,
} satisfies Omit<ExternalToolInput<"create_upload">, "requestId">;

/** The bytes the server verified and stored for an upload, as its completion hands them over. */
const bytesOf = (uploadId: string): StoredUploadBytes => ({
  uploadId,
  objectKey: `objects/${uploadId}/final`,
  contentType: declared.contentType,
  size: declared.byteSize,
  sha256: "a".repeat(64),
});

async function uploaded(assistant: Assistant) {
  const upload = await call<ExternalToolOutput<"create_upload">>(assistant, "create_upload", {
    requestId: crypto.randomUUID(),
    ...declared,
  });
  const file = await call<ExternalToolOutput<"complete_upload">>(
    assistant,
    "complete_upload",
    { requestId: crypto.randomUUID(), uploadId: upload.uploadId },
    { completed: bytesOf(upload.uploadId) },
  );
  return { upload, file };
}

test("an assistant can send a readable upload to an explicit destination without an inbox item", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  const { upload, file } = await uploaded(assistant);
  expect(upload).toMatchObject({
    uploadUrl: expect.stringMatching(/^https:\/\/storage\.test\/upload\//),
    method: "PUT",
    headers: { "Content-Type": "text/csv" },
    maxBytes: MAX_FILE_BYTES,
  });
  expect(file).toEqual({
    file: { type: "uploaded_file", fileId: upload.uploadId },
    filename: "notes.csv",
    contentType: "text/csv",
    size: 12,
  });
  const [stored] = await f.db.select().from(storedFiles).where(eq(storedFiles.id, upload.uploadId));
  expect(stored).toMatchObject({ uploadedByActorEntityId: assistant.actorId, publishedAt: null });
  await call(assistant, "complete_upload", {
    requestId: crypto.randomUUID(),
    uploadId: upload.uploadId,
  });
  expect((await storageUsage(f.db, f.orgA))?.usedBytes).toBe(file.size);
  const input = {
    requestId: crypto.randomUUID(),
    to: { conversationId: dm.id },
    topLevel: true,
    body: "",
    attachments: [file.file],
  };
  const posted = await call<ExternalToolOutput<"reply">>(assistant, "reply", input);
  expect(posted.handledItemId).toBeNull();
  expect(posted.attachments).toEqual([
    expect.objectContaining({ file: expect.objectContaining({ messageId: posted.messageId }) }),
  ]);
  const attachment = posted.attachments[0]!.file;
  if (attachment.type !== "message_attachment") throw new Error("Expected a message attachment.");
  const opened = await (
    await f.forSession("alice")
  ).files.messageContent({
    conversationId: dm.id,
    messageId: posted.messageId,
    attachmentId: attachment.attachmentId,
  });
  expect(opened.objectKey).toBe(stored!.objectKey);
  // A retry returns the same message with the same attachment, and posts nothing new.
  expect(await call(assistant, "reply", input)).toEqual(posted);
  expect(
    await f.db
      .select()
      .from(messageAttachments)
      .where(eq(messageAttachments.fileId, upload.uploadId)),
  ).toHaveLength(1);
});

test("an upload over the size limit or with a malformed type is refused before it is declared", async () => {
  const assistant = await externalAssistant(f);
  for (const input of [
    { ...declared, byteSize: MAX_FILE_BYTES + 1 },
    { ...declared, contentType: "csv" },
  ])
    expect(
      await rejection(
        call(assistant, "create_upload", { requestId: crypto.randomUUID(), ...input }),
      ),
    ).toHaveProperty("name", "ZodError");
  expect(await f.db.select().from(fileUploads)).toEqual([]);
});

test("an upload that never completed cannot be sent, and completing needs its stored bytes", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "Send it");
  const upload = await call<ExternalToolOutput<"create_upload">>(assistant, "create_upload", {
    requestId: crypto.randomUUID(),
    ...declared,
  });
  const reply = call(assistant, "reply", {
    requestId: crypto.randomUUID(),
    itemId: await dmItem(assistant),
    body: "",
    attachments: [{ type: "uploaded_file", fileId: upload.uploadId }],
  });
  expect(await rejection(reply)).toBeInstanceOf(AccessDeniedError);
  const complete = call(assistant, "complete_upload", {
    requestId: crypto.randomUUID(),
    uploadId: upload.uploadId,
  });
  expect(await rejection(complete)).toBeInstanceOf(ConflictError);
});

test("an assistant cannot complete another assistant's upload, even of the same owner", async () => {
  const assistant = await externalAssistant(f);
  const other = await externalAssistant(f, "alice", "Second");
  const upload = await call<ExternalToolOutput<"create_upload">>(assistant, "create_upload", {
    requestId: crypto.randomUUID(),
    ...declared,
  });
  const error = await rejection(
    call(
      other,
      "complete_upload",
      { requestId: crypto.randomUUID(), uploadId: upload.uploadId },
      { completed: bytesOf(upload.uploadId) },
    ),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("create_upload");
  expect(await f.db.select().from(storedFiles)).toEqual([]);
});

test("files from a message the assistant cannot read are refused for replies and URLs", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "Forward Bob's file");
  const hidden = await f
    .messaging("bob")
    .createConversation({ kind: "channel", name: "bob-only", private: true });
  const message = await f.messaging("bob").sendMessage(hidden.id, "Private");
  const source = {
    type: "message_attachment",
    messageId: message.id,
    attachmentId: crypto.randomUUID(),
  };
  const reply = call(assistant, "reply", {
    requestId: crypto.randomUUID(),
    itemId: await dmItem(assistant),
    body: "",
    attachments: [source],
  });
  expect(await rejection(reply)).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call(assistant, "get_file_url", { file: source }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("get_file_url signs a short-lived URL for a file the assistant can read", async () => {
  const assistant = await externalAssistant(f);
  const { file } = await uploaded(assistant);
  const url = await call<ExternalToolOutput<"get_file_url">>(assistant, "get_file_url", {
    file: file.file,
  });
  expect(url).toEqual({
    url: `https://storage.test/download/objects/${file.file.fileId}/final`,
    expiresAt: expect.any(String),
    contentType: "text/csv",
    byteSize: 12,
    fileName: "notes.csv",
  });
  // Another assistant's upload is not readable through its locator.
  const other = await externalAssistant(f, "alice", "Second");
  expect(await rejection(call(other, "get_file_url", { file: file.file }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("statements per upload, completion and reply; a reply without files reads no file table", async () => {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "Notes?");
  await f.messaging("alice").sendMessage(dm.id, "And the file?");
  const [first, second] = await inboxOf(f, assistant.id);
  const fileTables = /"(stored_files|message_attachments|file_uploads)"/;
  const measured = async (
    name: string,
    input: ExternalToolArguments,
    completed?: StoredUploadBytes,
  ) => {
    const recorded = recordQueries();
    const result = await call(assistant, name, input, { completed, db: recorded.db });
    return { result, queries: recorded.queries };
  };
  const plain = await measured("reply", {
    requestId: crypto.randomUUID(),
    itemId: first!.id,
    body: "No files",
  });
  expect(plain.queries.filter((query) => fileTables.test(query))).toEqual([]);
  const upload = await measured("create_upload", { requestId: crypto.randomUUID(), ...declared });
  const { uploadId } = externalStaticTools.create_upload.output.parse(upload.result);
  const complete = await measured(
    "complete_upload",
    { requestId: crypto.randomUUID(), uploadId },
    bytesOf(uploadId),
  );
  const withFile = await measured("reply", {
    requestId: crypto.randomUUID(),
    itemId: second!.id,
    body: "",
    attachments: [{ type: "uploaded_file", fileId: uploadId }],
  });
  // Statements without BEGIN and COMMIT. Upload creation orders admissions per uploader and
  // reads the workspace quota. Completion checks the billing limit and charges storage once.
  // A file reply also creates its private Files record and structured message source.
  expect({
    createUpload: upload.queries.length,
    completeUpload: complete.queries.length,
    replyWithFile: withFile.queries.length - plain.queries.length,
  }).toEqual({ createUpload: 7, completeUpload: 7, replyWithFile: 12 });
});
