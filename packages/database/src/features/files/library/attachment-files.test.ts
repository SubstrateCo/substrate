import { createFolder, listLibrary, updateFileRecord } from "@substrate/contracts/files/library";

import { RepositoryContext } from "../../../core/repository-context";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { createAcceptedMessagingService } from "../../../testing/messaging";
import { rejection } from "../../../testing/rejection";
import { related } from "../../context/records/related";
import { messagingMessages } from "../../messaging/schema";
import { insertMessageAttachments } from "../metadata";
import { createAttachmentRepository } from "../repository";
import { libraryRepository } from "./library";
import { libraryFiles } from "./library.schema";
import { beforeEach, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";

const f = setupDatabase();
const context = (actorEntityId = f.alice, userId = "alice") =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId });
const library = () => libraryRepository(context());

async function upload(filename = "Launch brief.txt") {
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename,
    contentType: "text/plain",
    size: 12,
    objectKey: `test/${id}`,
    sha256: "test",
  });
  return id;
}

beforeEach(async () => {
  await f.verifyEmails();
});

test("message uploads appear in Files and moving them does not revoke message attachments", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Launch" });
  const fileId = await upload();
  const message = await chat.sendMessage(channel.id, "Brief", undefined, undefined, [fileId]);
  const records = (await library().list(listLibrary.parse({}))).items;
  expect(records).toHaveLength(1);
  const file = records[0]!;
  expect(file).toMatchObject({ name: "Launch brief.txt", entityType: "file" });
  expect((await library().content(file.entityId)).id).toBe(fileId);
  const links = await related(
    context(),
    { userId: "alice", organizationId: f.orgA },
    file.entityId,
    {
      group: "messages",
    },
  );
  expect(links.messages?.items.some((item) => item.messageId === message.id)).toBe(true);

  const folder = await library().createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Organized" }),
  );
  const moved = await library().update(
    updateFileRecord.parse({
      requestId: crypto.randomUUID(),
      recordId: file.entityId,
      parentFolderId: folder.entityId,
      confirmAccessChange: true,
    }),
  );
  expect(moved.entityId).toBe(file.entityId);
  expect(moved.parentFolderId).toBe(folder.entityId);
  const bobFiles = createAttachmentRepository(context(f.bob, "bob"));
  expect(
    (
      await bobFiles.messageContent({
        conversationId: channel.id,
        messageId: message.id,
        attachmentId: message.attachments[0]!.id,
      })
    ).id,
  ).toBe(fileId);
  expect(
    await rejection(libraryRepository(context(f.bob, "bob")).get(file.entityId)),
  ).toBeInstanceOf(AccessDeniedError);
  await library().delete(file.entityId);
  expect(
    (
      await bobFiles.messageContent({
        conversationId: channel.id,
        messageId: message.id,
        attachmentId: message.attachments[0]!.id,
      })
    ).id,
  ).toBe(fileId);
});

test("record uploads appear once in Files and retain the attachment's source record", async () => {
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Review brief",
  });
  const fileId = await upload();
  const attachments = createAttachmentRepository(context());
  await attachments.add(task.entityId, [fileId]);
  await attachments.add(task.entityId, [fileId]);
  const records = (await library().list(listLibrary.parse({}))).items;
  expect(records).toHaveLength(1);
  expect((await library().content(records[0]!.entityId)).id).toBe(fileId);
  const links = await related(
    context(),
    { userId: "alice", organizationId: f.orgA },
    records[0]!.entityId,
    {
      group: "structure",
    },
  );
  expect(links.structure?.items.some((item) => item.entityId === task.entityId)).toBe(true);
});

test.each([
  ["../brief.txt", ".._brief.txt"],
  [".", "Attachment"],
])(
  "indexing upload name %s does not reject the message or rename its attachment",
  async (filename, indexedName) => {
    const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
    const channel = await chat.createConversation({ kind: "channel", name: "Uploads" });
    const fileId = await upload(filename);
    const message = await chat.sendMessage(channel.id, "Brief", undefined, undefined, [fileId]);
    expect(message.attachments[0]!.filename).toBe(filename);
    const files = (await library().list(listLibrary.parse({}))).items;
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toBe(indexedName);
  },
);

test("the backfill recovers existing attachments once without changing IDs or granting readers Files access", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Existing attachments" });
  const message = await chat.sendMessage(channel.id, "Existing brief");
  const fileId = await upload();
  // Model an attachment written before automatic Files indexing.
  const [attachment] = await insertMessageAttachments(
    f.db,
    {
      conversationId: channel.id,
      messageId: message.id,
      fileOrganizationId: f.orgA,
      addedByActorEntityId: f.alice,
    },
    [fileId],
  );
  await f.db.update(storedFiles).set({ publishedAt: new Date() }).where(eq(storedFiles.id, fileId));
  const deletedId = await upload();
  const deleted = await chat.sendMessage(channel.id, "Deleted source");
  await insertMessageAttachments(
    f.db,
    {
      conversationId: channel.id,
      messageId: deleted.id,
      fileOrganizationId: f.orgA,
      addedByActorEntityId: f.alice,
    },
    [deletedId],
  );
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, deleted.id));
  const migration = readFileSync(
    new URL("../../../../migrations/0092_attachment_file_library.sql", import.meta.url),
    "utf8",
  ).split("--> statement-breakpoint");
  for (let run = 0; run < 2; run++)
    await f.db.transaction(async (tx) => {
      for (const statement of migration) await tx.execute(sql.raw(statement));
    });
  const files = (await library().list(listLibrary.parse({}))).items;
  expect(files).toHaveLength(1);
  expect((await library().content(files[0]!.entityId)).id).toBe(fileId);
  expect(
    (await libraryRepository(context(f.bob, "bob")).list(listLibrary.parse({}))).items,
  ).toEqual([]);
  expect(
    (
      await createAttachmentRepository(context(f.bob, "bob")).messageContent({
        conversationId: channel.id,
        messageId: message.id,
        attachmentId: attachment!.id,
      })
    ).id,
  ).toBe(fileId);
  expect(
    await f.db
      .select()
      .from(libraryFiles)
      .where(
        and(eq(libraryFiles.organizationId, f.orgA), eq(libraryFiles.storedFileId, deletedId)),
      ),
  ).toEqual([]);
  const links = await related(
    context(),
    { userId: "alice", organizationId: f.orgA },
    files[0]!.entityId,
    {
      group: "messages",
    },
  );
  expect(links.messages?.items.some((item) => item.messageId === message.id)).toBe(true);
});
