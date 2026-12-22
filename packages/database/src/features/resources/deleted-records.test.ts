import { pictureObjectKey } from "@substrate/contracts/files/pictures";

import { createStorageRepository } from "../../core/storage/repository";
import { storageCandidates, storedFiles } from "../../core/storage/schema";
import { entities } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { attachmentReferences } from "../files/repository";
import { entityAttachments, messageAttachments } from "../files/schema";
import { messagingMessages } from "../messaging/schema";
import { beforeEach, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.verifyEmails();
});

async function storedFile() {
  const [file] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename: "plan.txt",
      contentType: "text/plain",
      size: 4,
      objectKey: crypto.randomUUID(),
      sha256: "a".repeat(64),
    })
    .returning();
  return file!;
}

test("deleting a project keeps its records but releases their files, discussion content and icon", async () => {
  const alice = f.forActor(f.alice);
  const session = await f.forSession("alice");
  const chat = f.messaging("alice");
  const project = await alice.projects.create({ name: "Launch" });
  await alice.projects.setPicture(
    project.entityId,
    `/api/v1/files/pictures/project-icon/${project.entityId}?v=${crypto.randomUUID()}`,
  );
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const earlier = await alice.tasks.create({ projectEntityId: project.entityId, title: "Old" });
  await alice.tasks.delete(earlier.entityId, project.entityId);
  const [deletedEarlier] = await f.db
    .select({ deletedAt: entities.deletedAt })
    .from(entities)
    .where(eq(entities.entityId, earlier.entityId));
  expect(deletedEarlier?.deletedAt).not.toBeNull();

  const [taskFile, discussionFile, sharedFile] = [
    await storedFile(),
    await storedFile(),
    await storedFile(),
  ];
  await session.files.add(task.entityId, [taskFile.id]);
  const discussion = await alice.tasks.ensureDiscussion(task.entityId);
  const comment = await chat.sendMessage(discussion, "secret plan", undefined, undefined, [
    discussionFile.id,
  ]);
  const channel = await chat.createConversation({
    kind: "channel",
    name: "general",
    private: false,
  });
  await chat.sendMessage(channel.id, "Also here", undefined, undefined, [sharedFile.id]);
  // An agent may attach a file that a message already carries to a record.
  await f.db.insert(entityAttachments).values({
    organizationId: f.orgA,
    entityId: task.entityId,
    fileOrganizationId: f.orgA,
    fileId: sharedFile.id,
    addedByActorEntityId: f.alice,
    position: 1,
  });

  await alice.projects.archive(project.entityId);
  await alice.projects.delete(project.entityId);

  const records = await f.db
    .select({ entityId: entities.entityId, deletedAt: entities.deletedAt })
    .from(entities)
    .where(inArray(entities.entityId, [project.entityId, task.entityId, earlier.entityId]));
  expect(records).toHaveLength(3);
  expect(records.every((record) => record.deletedAt !== null)).toBe(true);
  expect(records.find((record) => record.entityId === earlier.entityId)?.deletedAt).toEqual(
    deletedEarlier!.deletedAt,
  );

  const [message] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, comment.id));
  expect(message).toMatchObject({ body: "" });
  expect(message?.deletedAt).not.toBeNull();
  expect(
    await f.db
      .select()
      .from(entityAttachments)
      .where(eq(entityAttachments.entityId, task.entityId)),
  ).toEqual([]);
  expect(
    await f.db
      .select()
      .from(messageAttachments)
      .where(eq(messageAttachments.messageId, comment.id)),
  ).toEqual([]);

  await createStorageRepository(f.db, attachmentReferences).pruneUnusedFiles(
    new Date(Date.now() + 1000),
  );
  expect(
    (await f.db.select({ id: storedFiles.id }).from(storedFiles)).map((row) => row.id).sort(),
  ).toEqual([taskFile.id, discussionFile.id, sharedFile.id].sort());
  // The Files records are independent of the deleted project. Only deleting those records too
  // releases the task-only bytes; the shared message continues to retain its attachment.
  const saved = await alice.library.list({ view: "all", limit: 50 });
  for (const record of saved.items)
    if ((await alice.library.content(record.entityId)).id !== sharedFile.id)
      await alice.library.delete(record.entityId);
  await createStorageRepository(f.db, attachmentReferences).pruneUnusedFiles(
    new Date(Date.now() + 1000),
  );
  expect(await f.db.select({ id: storedFiles.id }).from(storedFiles)).toEqual([
    { id: sharedFile.id },
  ]);
  expect(
    await f.db.select({ objectKey: storageCandidates.objectKey }).from(storageCandidates),
  ).toContainEqual({
    objectKey: pictureObjectKey("project-icon", project.entityId),
  });
});
