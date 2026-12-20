import type { DatabaseExecutor } from "../../core/executor";
import { storedFiles } from "../../core/storage/schema";
import { messagingMessages } from "../messaging/schema";
import { entityAttachments, messageAttachments } from "./schema";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

const fileMetadata = {
  fileId: storedFiles.id,
  filename: storedFiles.filename,
  size: storedFiles.size,
  contentType: storedFiles.contentType,
};
/** Joins an attachment to its message; a deleted message's attachments drop out. */
export const attachedLiveMessage = and(
  eq(messagingMessages.id, messageAttachments.messageId),
  isNull(messagingMessages.deletedAt),
);
export async function messageAttachmentMetadata(db: DatabaseExecutor, messageIds: string[]) {
  if (!messageIds.length) return [];
  return db
    .select({
      id: messageAttachments.id,
      messageId: messageAttachments.messageId,
      position: messageAttachments.position,
      transcription: messageAttachments.transcription,
      ...fileMetadata,
    })
    .from(messageAttachments)
    .innerJoin(messagingMessages, attachedLiveMessage)
    .innerJoin(storedFiles, eq(storedFiles.id, messageAttachments.fileId))
    .where(inArray(messageAttachments.messageId, messageIds))
    .orderBy(asc(messageAttachments.position));
}
/** Attaches files to a new message in input order and returns their metadata in one statement. */
export async function insertMessageAttachments(
  db: DatabaseExecutor,
  message: {
    conversationId: string;
    messageId: string;
    fileOrganizationId: string;
    addedByActorEntityId: string;
  },
  fileIds: string[],
) {
  if (!fileIds.length) return [];
  const inserted = db.$with("inserted_attachments").as(
    db
      .insert(messageAttachments)
      .values(fileIds.map((fileId, position) => ({ ...message, fileId, position })))
      .returning({
        id: messageAttachments.id,
        messageId: messageAttachments.messageId,
        position: messageAttachments.position,
        fileId: messageAttachments.fileId,
        transcription: messageAttachments.transcription,
      }),
  );
  return db
    .with(inserted)
    .select({
      id: inserted.id,
      messageId: inserted.messageId,
      position: inserted.position,
      transcription: inserted.transcription,
      ...fileMetadata,
    })
    .from(inserted)
    .innerJoin(storedFiles, eq(storedFiles.id, inserted.fileId))
    .orderBy(asc(inserted.position));
}
/**
 * Attaches published files to a record from `position` on. A file already on the record stays
 * where it is. The caller checks edit access and publishes the files.
 */
export function insertRecordAttachments(
  db: DatabaseExecutor,
  record: { organizationId: string; entityId: string; addedByActorEntityId: string },
  fileIds: string[],
  position = 0,
) {
  if (!fileIds.length) return Promise.resolve([]);
  return db
    .insert(entityAttachments)
    .values(
      fileIds.map((fileId, index) => ({
        ...record,
        fileOrganizationId: record.organizationId,
        fileId,
        position: position + index,
      })),
    )
    .onConflictDoNothing({ target: [entityAttachments.entityId, entityAttachments.fileId] })
    .returning({ id: entityAttachments.id, fileId: entityAttachments.fileId });
}

/** A record's files in their order. The caller authorizes the record. */
export async function recordAttachmentMetadata(
  db: DatabaseExecutor,
  organizationId: string,
  entityId: string,
) {
  return db
    .select({ id: entityAttachments.id, position: entityAttachments.position, ...fileMetadata })
    .from(entityAttachments)
    .innerJoin(storedFiles, eq(storedFiles.id, entityAttachments.fileId))
    .where(
      and(
        eq(entityAttachments.organizationId, organizationId),
        eq(entityAttachments.entityId, entityId),
      ),
    )
    .orderBy(asc(entityAttachments.position));
}
