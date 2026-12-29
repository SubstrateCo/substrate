import { MAX_ATTACHMENTS, attachmentFileIds } from "@substrate/contracts/files/attachments";
import { attachmentTypes, recordTypes, type EntityType } from "@substrate/contracts/records";

import { archivedRecordMessage } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import type { EntityAccess, RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { messagingSession } from "../../core/session/messaging";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ValidationError } from "../../errors";
import { loadConversation, requireMessage } from "../messaging/access";
import { messagingMessages } from "../messaging/schema";
import { recordChangeHints } from "../realtime/routing";
import { queryTaskLocation } from "../tasks/queries/location";
import { queryTaskSource } from "../tasks/queries/queries";
import { createAttachmentFiles } from "./library/attachment-files";
import { hintFileRecords } from "./library/hints";
import { libraryFiles } from "./library/library.schema";
import {
  attachedLiveMessage,
  insertRecordAttachments,
  messageAttachmentMetadata,
  recordAttachmentMetadata,
} from "./metadata";
import { publishFiles } from "./publication";
import { entityAttachments, messageAttachments } from "./schema";
import { attachmentTranscriptions } from "./transcription";
import { and, eq, sql } from "drizzle-orm";

/** A stored file is still in use while a record or a message has it attached. */
export const attachmentReferences = sql`(exists (select 1 from ${entityAttachments} where ${entityAttachments.fileId} = ${storedFiles.id})
  or exists (select 1 from ${libraryFiles} where ${libraryFiles.storedFileId} = ${storedFiles.id})
  or exists (select 1 from ${messageAttachments} where ${messageAttachments.fileId} = ${storedFiles.id}))`;

const tooManyFiles = (type: EntityType) =>
  new ValidationError(
    `This ${recordTypes[type].label.toLowerCase()} can have up to ${MAX_ATTACHMENTS} files.`,
  );

/** The stored file of a live message attachment its reader can open in this organization. */
export async function resolveMessageAttachment(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  messageId: string,
  attachmentId: string,
) {
  const { message, conversation } = await requireMessage(db, identity, messageId);
  if (message.deletedAt) throw new AccessDeniedError();
  const [row] = await db
    .select({ file: storedFiles })
    .from(messageAttachments)
    .innerJoin(storedFiles, eq(storedFiles.id, messageAttachments.fileId))
    .where(
      and(
        eq(messageAttachments.conversationId, conversation.id),
        eq(messageAttachments.messageId, message.id),
        eq(messageAttachments.id, attachmentId),
      ),
    );
  if (!row || row.file.organizationId !== identity.organizationId) throw new AccessDeniedError();
  return row.file;
}

export function createAttachmentRepository(context: RepositoryContext) {
  const { db, scope } = context;
  if (!scope.userId) throw new AccessDeniedError();
  const identity = { userId: scope.userId, organizationId: scope.organizationId };
  const ofRecord = (entityId: string) =>
    and(
      eq(entityAttachments.organizationId, scope.organizationId),
      eq(entityAttachments.entityId, entityId),
    );

  /** A record of a type with `attach` that the caller can edit and that is not archived. */
  async function editableRecord(ctx: RepositoryContext, entityId: string) {
    const access = await ctx.authorize(entityId, "edit", {
      type: attachmentTypes,
      archivedMessage: archivedRecordMessage,
    });
    // Order capacity and position reads per record without changing its edit timestamp.
    await ctx.db
      .update(entities)
      .set({ updatedAt: entities.updatedAt })
      .where(
        and(eq(entities.organizationId, scope.organizationId), eq(entities.entityId, entityId)),
      );
    const existing = await ctx.db
      .select({
        id: entityAttachments.id,
        fileId: entityAttachments.fileId,
        position: entityAttachments.position,
      })
      .from(entityAttachments)
      .where(ofRecord(entityId));
    const next = Math.max(-1, ...existing.map((item) => item.position)) + 1;
    return { access, existing, next };
  }

  async function attach(
    ctx: RepositoryContext,
    entityId: string,
    fileIds: string[],
    position: number,
  ) {
    const rows = await insertRecordAttachments(
      ctx.db,
      {
        organizationId: scope.organizationId,
        entityId,
        addedByActorEntityId: ctx.scope.actorEntityId,
      },
      fileIds,
      position,
    );
    await hintFileRecords(ctx, fileIds);
    return rows;
  }

  async function attachOne(
    ctx: RepositoryContext,
    access: EntityAccess,
    fileId: string,
    position: number,
  ) {
    const entityId = access.entity.entityId;
    const [row] = await attach(ctx, entityId, [fileId], position);
    if (!row) {
      const [winner] = await ctx.db
        .select({ id: entityAttachments.id })
        .from(entityAttachments)
        .where(and(ofRecord(entityId), eq(entityAttachments.fileId, fileId)));
      if (!winner) throw new AccessDeniedError();
      return { id: winner.id, changed: false };
    }
    for (const hint of recordChangeHints(scope.organizationId, access.entity))
      ctx.effects.hint(hint);
    return { id: row.id, changed: true };
  }

  return {
    ...attachmentTranscriptions(context),
    /** The files attached to a record its reader can open. */
    async list(entityId: string) {
      await context.requireAccess(entityId, "view", { type: attachmentTypes });
      return recordAttachmentMetadata(db, scope.organizationId, entityId);
    },
    /**
     * The files of the message a task was created from. They keep the message's access: a
     * reader who cannot open the source message gets no source and no files.
     */
    async listTaskSource(input: { taskEntityId: string; projectEntityId: string }) {
      const task = await queryTaskLocation(context, input.taskEntityId);
      if (task.projectEntityId !== input.projectEntityId) throw new AccessDeniedError();
      const source = await queryTaskSource(context, identity, input.taskEntityId);
      if (!source) return { source: null, attachments: [] };
      const attachments = await messageAttachmentMetadata(db, [source.id]);
      return {
        source: { conversationId: source.conversationId, messageId: source.id },
        attachments: attachments.map(({ messageId: _messageId, ...attachment }) => attachment),
      };
    },
    /** Attaches the caller's newly uploaded files to a record. */
    add(entityId: string, fileIds: string[]) {
      return context.transaction(async (ctx) => {
        if (!fileIds.length || !attachmentFileIds.safeParse(fileIds).success)
          throw new ValidationError(`Select up to ${MAX_ATTACHMENTS} distinct files.`);
        const { access, existing, next } = await editableRecord(ctx, entityId);
        const attached = new Set(existing.map((item) => item.fileId));
        const toAttach = fileIds.filter((id) => !attached.has(id));
        if (!toAttach.length) return;
        if (existing.length + toAttach.length > MAX_ATTACHMENTS)
          throw tooManyFiles(access.entity.entityType);
        await publishFiles(ctx, access, toAttach);
        await createAttachmentFiles(ctx, toAttach);
        await attach(ctx, entityId, toAttach, next);
        for (const hint of recordChangeHints(scope.organizationId, access.entity))
          ctx.effects.hint(hint);
      });
    },
    /** The caller resolved and authorized this existing attachment in the same transaction. */
    addResolvedFile(entityId: string, fileId: string, reused: boolean) {
      return context.transaction(async (ctx) => {
        const { access, existing, next } = await editableRecord(ctx, entityId);
        const attached = existing.find((file) => file.fileId === fileId);
        if (attached) return { id: attached.id, changed: false };
        if (existing.length >= MAX_ATTACHMENTS) throw tooManyFiles(access.entity.entityType);
        if (!reused) {
          await publishFiles(ctx, access, [fileId]);
          await createAttachmentFiles(ctx, [fileId]);
        }
        return attachOne(ctx, access, fileId, next);
      });
    },
    /**
     * Shares a file that is already attached to a message with a record's readers. The caller
     * must be able to edit the record and read the message. The record references the same
     * stored file, so no bytes are copied, and removing it from the record leaves the message
     * unchanged.
     */
    addFromMessage(input: { entityId: string; messageId: string; attachmentId: string }) {
      return context.transaction(async (ctx) => {
        const { access, existing, next } = await editableRecord(ctx, input.entityId);
        const source = await resolveMessageAttachment(
          ctx.db,
          identity,
          input.messageId,
          input.attachmentId,
        );
        const attached = existing.find((item) => item.fileId === source.id);
        if (attached) return { id: attached.id, changed: false };
        if (existing.length >= MAX_ATTACHMENTS) throw tooManyFiles(access.entity.entityType);
        return attachOne(ctx, access, source.id, next);
      });
    },
    remove(entityId: string, attachmentId: string) {
      return context.transaction(async (ctx) => {
        const { access } = await editableRecord(ctx, entityId);
        const removed = await ctx.db
          .delete(entityAttachments)
          .where(and(ofRecord(entityId), eq(entityAttachments.id, attachmentId)))
          .returning();
        if (!removed.length) throw new AccessDeniedError();
        await hintFileRecords(
          ctx,
          removed.map((row) => row.fileId),
        );
        for (const hint of recordChangeHints(scope.organizationId, access.entity))
          ctx.effects.hint(hint);
        return { id: attachmentId };
      });
    },
    /** The stored file of a record attachment its reader can open. */
    async content(entityId: string, attachmentId: string) {
      await context.requireAccess(entityId, "view", { type: attachmentTypes });
      const [row] = await db
        .select({ file: storedFiles })
        .from(entityAttachments)
        .innerJoin(storedFiles, eq(storedFiles.id, entityAttachments.fileId))
        .where(and(ofRecord(entityId), eq(entityAttachments.id, attachmentId)));
      if (!row) throw new AccessDeniedError();
      return row.file;
    },
    async messageContent(input: {
      conversationId: string;
      messageId: string;
      attachmentId: string;
    }) {
      // Reads only: a read-committed transaction would add BEGIN and COMMIT, not one snapshot.
      await messagingSession(db, identity);
      await loadConversation(db, identity, input.conversationId);
      const [row] = await db
        .select({ file: storedFiles })
        .from(messageAttachments)
        .innerJoin(messagingMessages, attachedLiveMessage)
        .innerJoin(storedFiles, eq(storedFiles.id, messageAttachments.fileId))
        .where(
          and(
            eq(messageAttachments.conversationId, input.conversationId),
            eq(messageAttachments.messageId, input.messageId),
            eq(messageAttachments.id, input.attachmentId),
          ),
        );
      if (!row) throw new AccessDeniedError();
      return row.file;
    },
  };
}
