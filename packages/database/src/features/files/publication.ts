import { attachmentFileIds } from "@substrate/contracts/files/attachments";

import { actors } from "../../core/actors/schema";
import type { Authorized, RepositoryContext } from "../../core/repository-context";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ValidationError } from "../../errors";
import type { Conversation } from "../messaging/access";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

export async function publishFiles(
  ctx: RepositoryContext,
  _destination: Authorized<unknown, "edit"> | Conversation,
  ids: string[],
) {
  if (!attachmentFileIds.safeParse(ids).success)
    throw new ValidationError("Select up to 10 distinct files.");
  if (!ids.length) return;
  const uploader = ctx.db
    .select({ userId: actors.userId })
    .from(actors)
    .where(
      and(
        eq(actors.organizationId, ctx.scope.organizationId),
        eq(actors.entityId, ctx.scope.actorEntityId),
        eq(actors.type, "human"),
      ),
    );
  const files = await ctx.db
    .update(storedFiles)
    .set({ publishedAt: new Date() })
    .where(
      and(
        inArray(storedFiles.id, ids),
        eq(storedFiles.organizationId, ctx.scope.organizationId),
        eq(storedFiles.purpose, "file"),
        or(
          and(eq(storedFiles.uploadedBy, uploader), isNull(storedFiles.uploadedByActorEntityId)),
          eq(storedFiles.uploadedByActorEntityId, ctx.scope.actorEntityId),
        ),
        isNull(storedFiles.publishedAt),
      ),
    )
    .returning({ id: storedFiles.id });
  if (files.length !== ids.length) throw new AccessDeniedError();
}
