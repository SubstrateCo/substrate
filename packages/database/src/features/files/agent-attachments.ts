import { attachmentFileIds, type FileSource } from "@substrate/contracts/files/attachments";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ValidationError } from "../../errors";
import { requireMessage } from "../messaging/access";
import { libraryRepository } from "./library/library";
import { entityAttachments, messageAttachments } from "./schema";
import { and, eq } from "drizzle-orm";

/** Resolves each explicit sharing source, never a bare stored-file ID. */
export async function resolveAgentAttachments(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  sources: FileSource[],
) {
  const files: { id: string; uploaded: boolean }[] = [];
  for (const source of sources) {
    let fileId: string | undefined;
    let uploaded = false;
    if (source.type === "uploaded_file") {
      const [file] = await ctx.db
        .select({ id: storedFiles.id, publishedAt: storedFiles.publishedAt })
        .from(storedFiles)
        .where(
          and(
            eq(storedFiles.id, source.fileId),
            eq(storedFiles.organizationId, ctx.scope.organizationId),
            eq(storedFiles.purpose, "file"),
            eq(storedFiles.uploadedByActorEntityId, ctx.scope.actorEntityId),
          ),
        );
      fileId = file?.id;
      uploaded = file?.publishedAt === null;
    } else if (source.type === "file_record") {
      fileId = (await libraryRepository(ctx).content(source.recordId)).id;
    } else if (source.type === "message_attachment") {
      const { message, conversation } = await requireMessage(ctx.db, identity, source.messageId);
      if (message.deletedAt || conversation.organizationId !== ctx.scope.organizationId)
        throw new AccessDeniedError();
      const [file] = await ctx.db
        .select({ id: messageAttachments.fileId })
        .from(messageAttachments)
        .where(
          and(
            eq(messageAttachments.id, source.attachmentId),
            eq(messageAttachments.messageId, message.id),
            eq(messageAttachments.conversationId, conversation.id),
            eq(messageAttachments.fileOrganizationId, ctx.scope.organizationId),
          ),
        );
      fileId = file?.id;
    } else {
      await ctx.requireAccess(source.recordId, "view");
      const [file] = await ctx.db
        .select({ id: entityAttachments.fileId })
        .from(entityAttachments)
        .where(
          and(
            eq(entityAttachments.organizationId, ctx.scope.organizationId),
            eq(entityAttachments.entityId, source.recordId),
            eq(entityAttachments.id, source.attachmentId),
          ),
        );
      fileId = file?.id;
    }
    if (!fileId) throw new AccessDeniedError();
    files.push({ id: fileId, uploaded });
  }
  if (!attachmentFileIds.safeParse(files.map((file) => file.id)).success)
    throw new ValidationError(
      "Select up to 10 distinct files. Do not attach the same file through two sources.",
    );
  return {
    fileIds: files.map((file) => file.id),
    reusedFileIds: files.flatMap((file) => (file.uploaded ? [] : [file.id])),
  };
}
