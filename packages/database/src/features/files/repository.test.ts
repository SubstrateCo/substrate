import { MAX_ATTACHMENTS } from "@substrate/contracts/files/attachments";

import type { SessionIdentity } from "../../core/session/identity";
import { createStorageRepository } from "../../core/storage/repository";
import { storedFiles } from "../../core/storage/schema";
import {
  AccessDeniedError,
  ConflictError,
  ValidationError,
  isForeignKeyViolation,
} from "../../errors";
import { measureDatabaseWork } from "../../measurement";
import { createRepositories } from "../../repositories";
import { member } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { backendOf, raceCommit, untilBlockedBy } from "../../testing/locks";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { createContextService } from "../context/service";
import { messagingMessages } from "../messaging/schema";
import { createMessagingService } from "../messaging/service";
import { attachmentReferences } from "./repository";
import { entityAttachments, messageAttachments } from "./schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const scope = () => ({ userId: "alice", organizationId: f.orgA });
const repositories = (identity: SessionIdentity) => createRepositories(f.db).forSession(identity);
const files = async (identity: SessionIdentity = scope()) => (await repositories(identity)).files;
async function staged(userId = "alice", organizationId = f.orgA) {
  const [file] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      uploadedBy: userId,
      purpose: "file",
      filename: "launch.txt",
      contentType: "text/plain",
      size: 6,
      objectKey: `objects/${crypto.randomUUID()}`,
      sha256: "a".repeat(64),
    })
    .returning();
  return file!;
}
async function task() {
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const task = await f
    .forActor(f.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  return { projectEntityId: project.entityId, taskEntityId: task.entityId };
}

test.each([1, 2])("concurrent additions with %i attachment slots left", async (slots) => {
  const { taskEntityId: id } = await task();
  const repo = await files();
  const initial = await Promise.all(
    Array.from({ length: MAX_ATTACHMENTS - slots }, () => staged()),
  );
  await repo.add(
    id,
    initial.map((file) => file.id),
  );
  const a = await staged();
  const b = await staged();
  const second = raceCommit(
    async (tx) => (await createRepositories(tx).forSession(scope())).files.add(id, [a.id]),
    () => repo.add(id, [b.id]),
  );
  if (slots === 1) expect(await rejection(second)).toBeInstanceOf(ValidationError);
  else await second;
  const rows = await f.db
    .select()
    .from(entityAttachments)
    .where(eq(entityAttachments.entityId, id))
    .orderBy(entityAttachments.position);
  expect(rows.map((row) => row.position)).toEqual(
    Array.from({ length: MAX_ATTACHMENTS }, (_, i) => i),
  );
  expect(rows.at(-1)?.fileId).toBe(slots === 1 ? a.id : b.id);
});

test("task attachments inherit access, reject uploader backdoors, and block blob deletion", async () => {
  const target = await task();
  const file = await staged();
  await (await files()).add(target.taskEntityId, [file.id]);
  await (await files()).add(target.taskEntityId, [file.id]);
  const second = await staged();
  await (await files()).add(target.taskEntityId, [file.id, second.id]);
  const attachments = await (await files()).list(target.taskEntityId);
  expect(attachments).toHaveLength(2);
  const [attachment, secondAttachment] = attachments;
  expect(secondAttachment).toMatchObject({ fileId: second.id });
  await (await files()).remove(target.taskEntityId, secondAttachment!.id);
  expect(await (await files()).list(target.taskEntityId)).toHaveLength(1);
  expect(attachment).toMatchObject({ fileId: file.id, filename: "launch.txt" });
  expect(await (await files()).content(target.taskEntityId, attachment!.id)).toMatchObject({
    id: file.id,
  });
  expect(
    await rejection(
      (await files({ userId: "bob", organizationId: f.orgA })).list(target.taskEntityId),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: target.projectEntityId, actorEntityId: f.bob, level: "view" });
  const viewer = { userId: "bob", organizationId: f.orgA };
  expect((await (await files(viewer)).list(target.taskEntityId))[0]!.fileId).toBe(file.id);
  expect(
    await rejection((await files(viewer)).remove(target.taskEntityId, attachment!.id)),
  ).toBeInstanceOf(AccessDeniedError);
  await f
    .forActor(f.alice)
    .permissions.revoke({ entityId: target.projectEntityId, actorEntityId: f.bob });
  expect(
    await rejection((await files(viewer)).content(target.taskEntityId, attachment!.id)),
  ).toBeInstanceOf(AccessDeniedError);
  const storage = createStorageRepository(f.db, attachmentReferences);
  expect(await storage.getReadable(scope(), file.id)).toBeNull();
  expect(await rejection(storage.deleteFile(scope(), file.id))).toBeInstanceOf(ConflictError);
  await (await files()).remove(target.taskEntityId, attachment!.id);
  expect(await (await files()).list(target.taskEntityId)).toEqual([]);
  expect(
    await rejection((await files()).content(target.taskEntityId, attachment!.id)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("pruning surfaces a missing reference check and rolls the batch back", async () => {
  const chat = createAcceptedMessagingService(f.db, scope());
  const channel = await chat.createConversation({ kind: "channel", name: "files", private: true });
  const attached = await staged();
  await chat.sendMessage(channel.id, "Keep", undefined, undefined, [attached.id]);
  const unused = await staged();
  const incomplete = createStorageRepository(f.db, sql`false`);
  const error = await rejection(incomplete.pruneUnusedFiles(new Date(Date.now() + 1000)));
  expect(isForeignKeyViolation(error)).toBe(true);
  expect(await f.db.select().from(storedFiles).where(eq(storedFiles.id, unused.id))).toHaveLength(
    1,
  );
});

test.each(["delete", "prune"] as const)(
  "%s removes an unused file but keeps another organization's message attachment",
  async (operation) => {
    const partner = { userId: "outsider", organizationId: f.orgB };
    const chat = createAcceptedMessagingService(f.db, partner);
    const conversation = await chat.createConversation({
      kind: "channel",
      name: "protected-files",
      private: true,
    });
    const protectedFile = await staged(partner.userId, partner.organizationId);
    await chat.sendMessage(conversation.id, "Keep this file", undefined, undefined, [
      protectedFile.id,
    ]);
    const unused = await staged();
    const storage = createStorageRepository(f.db, attachmentReferences);

    if (operation === "delete") await storage.deleteFile(scope(), unused.id);
    else await storage.pruneUnusedFiles(new Date(Date.now() + 1000));

    expect(await f.db.select({ id: storedFiles.id }).from(storedFiles)).toEqual([
      { id: protectedFile.id },
    ]);
    expect(
      await f.db.select({ fileId: messageAttachments.fileId }).from(messageAttachments),
    ).toEqual([{ fileId: protectedFile.id }]);
    expect(
      (await storage.cleanupCandidates(new Date(Date.now() + 1000))).map((row) => row.objectKey),
    ).toContain(unused.objectKey);
  },
);

test("attaching record files does not reload metadata discarded by the HTTP mutation", async () => {
  const target = await task();
  const file = await staged();
  const { db, queries } = recordQueries();
  const repositories = await createRepositories(db).forSession(scope());
  await repositories.files.add(target.taskEntityId, [file.id]);
  const insertedAt = queries.findIndex((query) =>
    query.startsWith('insert into "entity_attachments"'),
  );
  expect(insertedAt).toBeGreaterThanOrEqual(0);
  expect(
    queries
      .slice(insertedAt + 1)
      .filter((query) => query.startsWith("select") && query.includes('"stored_files"')),
  ).toEqual([]);
  expect(await repositories.files.list(target.taskEntityId)).toMatchObject([
    { fileId: file.id, filename: file.filename },
  ]);
});

test("invalid files roll back the full attachment batch and cannot cross organizations", async () => {
  const target = await task();
  const file = await staged();
  const foreign = await staged("outsider", f.orgB);
  expect(
    await rejection((await files()).add(target.taskEntityId, [file.id, foreign.id])),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await (await files()).list(target.taskEntityId)).toEqual([]);
  const [unchanged] = await f.db.select().from(storedFiles).where(eq(storedFiles.id, file.id));
  expect(unchanged!.publishedAt).toBeNull();
  expect(
    await rejection(
      (await files({ userId: "bob", organizationId: f.orgA })).add(target.taskEntityId, [file.id]),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a new message inserts and returns its attachments in one statement, in input order", async () => {
  const chat = createAcceptedMessagingService(f.db, scope());
  const conversation = await chat.createConversation({ kind: "channel", name: "ordered" });
  const uploads = await Promise.all([staged(), staged(), staged()]);
  await Promise.all(
    uploads.map((file, index) =>
      f.db
        .update(storedFiles)
        .set({ filename: `file-${index}.txt`, size: 10 + index, contentType: `text/x-${index}` })
        .where(eq(storedFiles.id, file.id)),
    ),
  );
  const order = [uploads[2]!, uploads[0]!, uploads[1]!];
  const { db, queries } = recordQueries();
  const recorded = createMessagingService(db, scope());
  const sent = await recorded.sendMessage(
    conversation.id,
    "Files",
    undefined,
    crypto.randomUUID(),
    order.map((file) => file.id),
  );
  const rows = await f.db
    .select()
    .from(messageAttachments)
    .where(eq(messageAttachments.messageId, sent.id));
  expect(sent.attachments).toEqual(
    order.map((file, position) => ({
      id: rows.find((row) => row.fileId === file.id)!.id,
      messageId: sent.id,
      position,
      fileId: file.id,
      filename: `file-${uploads.indexOf(file)}.txt`,
      size: 10 + uploads.indexOf(file),
      contentType: `text/x-${uploads.indexOf(file)}`,
      transcription: null,
    })),
  );
  expect(rows.toSorted((a, b) => a.position - b.position).map((row) => row.fileId)).toEqual(
    order.map((file) => file.id),
  );
  expect(queries.filter((query) => query.includes('"message_attachments"'))).toHaveLength(1);
  expect(queries.find((query) => query.includes('"message_attachments"'))).toMatch(
    /^with "\w+" as \(insert into "message_attachments"/,
  );

  queries.length = 0;
  await recorded.sendMessage(conversation.id, "No files");
  expect(queries.filter((query) => query.includes('"message_attachments"'))).toEqual([]);
});

test("replays compare the ordered file set, and invalid new files roll back the message", async () => {
  const chat = createAcceptedMessagingService(f.db, scope());
  const conversation = await chat.createConversation({ kind: "channel", name: "replays" });
  const [first, second] = await Promise.all([staged(), staged()]);
  const requestId = crypto.randomUUID();
  const sent = await chat.sendMessage(conversation.id, "", undefined, requestId, [
    first!.id,
    second!.id,
  ]);
  const replayed = await chat.sendMessage(conversation.id, "", undefined, requestId, [
    first!.id,
    second!.id,
  ]);
  expect(replayed.attachments).toEqual(sent.attachments);
  for (const changed of [[second!.id, first!.id], [first!.id], [first!.id, second!.id, "x"]])
    expect(
      await rejection(chat.sendMessage(conversation.id, "", undefined, requestId, changed)),
    ).toBeInstanceOf(ConflictError);

  const valid = await staged();
  const foreign = await staged("outsider", f.orgB);
  for (const invalid of [foreign.id, first!.id, crypto.randomUUID()])
    expect(
      await rejection(
        chat.sendMessage(conversation.id, "", undefined, undefined, [valid.id, invalid]),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  expect(
    (await f.db.select({ id: messagingMessages.id }).from(messagingMessages)).map((row) => row.id),
  ).toEqual([sent.id]);
  expect(await f.db.select().from(messageAttachments)).toHaveLength(2);
  const [unpublished] = await f.db.select().from(storedFiles).where(eq(storedFiles.id, valid.id));
  expect(unpublished!.publishedAt).toBeNull();
});

test("attachment-only messages replay safely and private files do not become admin-readable", async () => {
  const chat = createAcceptedMessagingService(f.db, scope());
  const conversation = await chat.createConversation({
    kind: "channel",
    name: "private",
    private: true,
  });
  const file = await staged();
  const requestId = crypto.randomUUID();
  const sent = await chat.sendMessage(conversation.id, "", undefined, requestId, [file.id]);
  expect(sent.attachments).toHaveLength(1);
  expect((await chat.listMessages(conversation.id))[0]!.attachments[0]!.filename).toBe(
    "launch.txt",
  );
  expect((await chat.sendMessage(conversation.id, "", undefined, requestId, [file.id])).id).toBe(
    sent.id,
  );
  expect(
    await rejection(chat.sendMessage(conversation.id, "changed", undefined, requestId, [])),
  ).toBeInstanceOf(ConflictError);
  const target = {
    conversationId: conversation.id,
    messageId: sent.id,
    attachmentId: sent.attachments[0]!.id,
  };
  const repository = await files();
  const read = await measureDatabaseWork(() => repository.messageContent(target));
  expect(read.result.id).toBe(file.id);
  expect(read.statements).toBeLessThanOrEqual(3);
  await f.db.update(member).set({ role: "admin" }).where(eq(member.id, "bob-a"));
  expect(
    await rejection(
      (await files({ userId: "bob", organizationId: f.orgA })).messageContent(target),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("partner downloads use conversation access, not the file's organization", async () => {
  const chat = createAcceptedMessagingService(f.db, scope());
  const conversation = await chat.createConversation({
    kind: "channel",
    name: "partners",
    private: true,
    emails: ["outside@example.com"],
  });
  const file = await staged();
  const sent = await chat.sendMessage(conversation.id, "Shared", undefined, undefined, [file.id]);
  const target = {
    conversationId: conversation.id,
    messageId: sent.id,
    attachmentId: sent.attachments[0]!.id,
  };
  expect(
    (await (await files({ userId: "outsider", organizationId: f.orgB })).messageContent(target)).id,
  ).toBe(file.id);
  const partner = createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  });
  await partner.leaveConversation(conversation.id);
  expect(
    await rejection(
      (await files({ userId: "outsider", organizationId: f.orgB })).messageContent(target),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("cleanup retains published references after uploader deletion and collects detached files", async () => {
  const target = await task();
  const file = await staged();
  const abandoned = await staged();
  await (await files()).add(target.taskEntityId, [file.id]);
  await f.db.update(storedFiles).set({ createdAt: new Date(0), uploadedBy: null });
  const storage = createStorageRepository(f.db, attachmentReferences);
  await storage.pruneUnusedFiles(new Date());
  expect((await f.db.select().from(storedFiles)).map((row) => row.id)).toEqual([file.id]);
  expect((await storage.cleanupCandidates(new Date())).map((row) => row.objectKey)).toContain(
    abandoned.objectKey,
  );
  const [attachment] = await (await files()).list(target.taskEntityId);
  await (await files()).remove(target.taskEntityId, attachment!.id);
  await storage.pruneUnusedFiles(new Date());
  // Detaching no longer discards the upload: its automatic Files entry still holds the bytes.
  expect((await f.db.select().from(storedFiles)).map((row) => row.id)).toEqual([file.id]);
  const library = f.forActor(f.alice).library;
  const saved = await library.list({ query: "launch.txt", view: "all", limit: 50 });
  await library.delete(saved.items[0]!.entityId);
  await storage.pruneUnusedFiles(new Date());
  expect(await f.db.select().from(storedFiles)).toEqual([]);
});

test("creating a task and its files is atomic, and a published file cannot be republished", async () => {
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const file = await staged();
  const created = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "With file",
    attachmentFileIds: [file.id],
  });
  expect(await (await files()).list(created.entityId)).toHaveLength(1);
  expect(
    await rejection(
      f.forActor(f.alice).tasks.create({
        projectEntityId: project.entityId,
        title: "Cannot reuse",
        attachmentFileIds: [file.id],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await f.forActor(f.alice).tasks.list(project.entityId)).map((row) => row.title)).toEqual([
    "With file",
  ]);
});

test("cleanup that overlaps a publication cannot remove the published attachment", async () => {
  const target = await task();
  const file = await staged();
  const unused = await staged();
  await f.db
    .update(storedFiles)
    .set({ createdAt: new Date(0) })
    .where(eq(storedFiles.id, file.id));
  const published = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const publishing = f.db.transaction(async (tx) => {
    const workspace = await createRepositories(tx).forSession(scope());
    await workspace.files.add(target.taskEntityId, [file.id]);
    published.resolve(await backendOf(tx));
    await release.promise;
  });
  const holder = await published.promise;
  const storage = createStorageRepository(f.db, attachmentReferences);
  let finished = false;
  const pruning = storage.pruneUnusedFiles(new Date(Date.now() + 1000)).then(() => {
    finished = true;
  });
  try {
    await untilBlockedBy(holder, pruning);
    expect(finished).toBe(true);
    expect(await storage.getReadable(scope(), unused.id)).toBeNull();
  } finally {
    release.resolve();
    await Promise.all([publishing, pruning]);
  }
  expect((await f.db.select().from(storedFiles)).map((row) => row.id)).toEqual([file.id]);
  await storage.pruneUnusedFiles(new Date());
  expect((await (await files()).list(target.taskEntityId))[0]!.fileId).toBe(file.id);
  expect((await f.db.select().from(storedFiles)).map((row) => row.id)).toEqual([file.id]);
});

test("concurrent publication and deletion have exactly one winner", async () => {
  const target = await task();
  const storage = createStorageRepository(f.db, attachmentReferences);
  for (let attempt = 0; attempt < 8; attempt++) {
    const file = await staged();
    const publish = async () => (await files()).add(target.taskEntityId, [file.id]);
    const remove = () => storage.deleteFile(scope(), file.id);
    const operations = attempt % 2 === 0 ? [publish(), remove()] : [remove(), publish()];
    const outcomes = await Promise.allSettled(operations);
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const attachments = (await (await files()).list(target.taskEntityId)).filter(
      (item) => item.fileId === file.id,
    );
    const remaining = await f.db.select().from(storedFiles).where(eq(storedFiles.id, file.id));
    const published = outcomes[attempt % 2 === 0 ? 0 : 1]!.status === "fulfilled";
    expect(attachments).toHaveLength(published ? 1 : 0);
    expect(remaining).toHaveLength(published ? 1 : 0);
    const failure = outcomes.find((result) => result.status === "rejected");
    expect(failure?.status === "rejected" ? failure.reason : undefined).toBeInstanceOf(
      published ? ConflictError : AccessDeniedError,
    );
  }
});

test("database constraints reject attachments from another organization", async () => {
  const target = await task();
  const foreign = await staged("outsider", f.orgB);
  await rejection(
    f.db
      .insert(entityAttachments)
      .values({
        organizationId: f.orgA,
        entityId: target.taskEntityId,
        fileOrganizationId: f.orgB,
        fileId: foreign.id,
        addedByActorEntityId: f.outsider,
        position: 0,
      })
      .execute(),
  );
});

test("deleting a thread root detaches reply files, blocks old attachment URLs, and rejects send retries", async () => {
  const chat = createAcceptedMessagingService(f.db, scope());
  const conversation = await chat.createConversation({ kind: "channel", name: "deleted-files" });
  const file = await staged();
  const requestId = crypto.randomUUID();
  const root = await chat.sendMessage(conversation.id, "root");
  const sent = await chat.sendMessage(conversation.id, "", root.id, requestId, [file.id]);
  const attachmentId = sent.attachments[0]!.id;
  await chat.deleteMessage(root.id);
  expect((await chat.listMessages(conversation.id, root.id))[0]).toMatchObject({
    body: "",
    attachments: [],
    deletedAt: expect.any(Date),
  });
  expect(await f.db.select().from(messageAttachments)).toEqual([]);
  expect(
    await createStorageRepository(f.db, attachmentReferences).getReadable(scope(), file.id),
  ).toBeNull();
  expect(
    await rejection(
      (await files()).messageContent({
        conversationId: conversation.id,
        messageId: sent.id,
        attachmentId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      (await files({ userId: "bob", organizationId: f.orgA })).messageContent({
        conversationId: conversation.id,
        messageId: sent.id,
        attachmentId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(chat.sendMessage(conversation.id, "", undefined, requestId, [file.id])),
  ).toBeInstanceOf(ConflictError);
  expect((await chat.listMessages(conversation.id))[0]!.attachments).toEqual([]);
});

test("source message files follow message access, not task access", async () => {
  const chat = createAcceptedMessagingService(f.db, scope());
  const channel = await chat.createConversation({ kind: "channel", name: "bugs", private: true });
  const file = await staged();
  const report = await chat.sendMessage(channel.id, "Broken icon", undefined, undefined, [file.id]);
  const project = await f.forActor(f.alice).projects.create({ name: "Bugs" });
  const task = await createContextService(f.db, scope()).createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: report.id,
    projectEntityId: project.entityId,
    title: "Fix icon",
  });
  const target = { projectEntityId: project.entityId, taskEntityId: task.entityId };
  const source = () => repositories(scope()).then((repos) => repos.files.listTaskSource(target));
  expect(await source()).toEqual({
    source: { conversationId: channel.id, messageId: report.id },
    attachments: [
      {
        id: report.attachments[0]!.id,
        position: 0,
        fileId: file.id,
        filename: "launch.txt",
        size: 6,
        contentType: "text/plain",
        transcription: null,
      },
    ],
  });

  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level: "view" });
  const bob = { userId: "bob", organizationId: f.orgA };
  expect(await (await repositories(bob)).files.listTaskSource(target)).toEqual({
    source: null,
    attachments: [],
  });
  const share = {
    entityId: task.entityId,
    messageId: report.id,
    attachmentId: report.attachments[0]!.id,
  };
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level: "edit" });
  expect(await rejection((await repositories(bob)).files.addFromMessage(share))).toBeInstanceOf(
    AccessDeniedError,
  );
  const attach = async () =>
    (await (await repositories(scope())).files.addFromMessage(share)).result.changed;
  expect([await attach(), await attach()]).toEqual([true, false]);
  expect((await (await files(bob)).list(target.taskEntityId)).map((item) => item.fileId)).toEqual([
    file.id,
  ]);

  await chat.deleteMessage(report.id);
  expect((await source()).attachments).toEqual([]);
});

test("a partner organization's message file cannot be shared to a task", async () => {
  const partner = { userId: "outsider", organizationId: f.orgB };
  const chat = createAcceptedMessagingService(f.db, scope());
  const conversation = await chat.createConversation({
    kind: "channel",
    name: "partners",
    private: true,
    emails: ["outside@example.com"],
  });
  const foreign = await staged(partner.userId, partner.organizationId);
  const sent = await createAcceptedMessagingService(f.db, partner).sendMessage(
    conversation.id,
    "Ours",
    undefined,
    undefined,
    [foreign.id],
  );
  const target = await task();
  expect(
    await rejection(
      (await repositories(scope())).files.addFromMessage({
        entityId: target.taskEntityId,
        messageId: sent.id,
        attachmentId: sent.attachments[0]!.id,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await (await files()).list(target.taskEntityId)).toEqual([]);
});
