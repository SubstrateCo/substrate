import { recordHint } from "@substrate/contracts/realtime";

import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { libraryFiles } from "./library.schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

/** Attachment changes refresh the saved file's backlinks without sharing either record. */
export async function hintFileRecords(ctx: RepositoryContext, fileIds: string[]) {
  if (!fileIds.length) return;
  const rows = await ctx.db
    .select({
      entityId: entities.entityId,
      accessEntityId: entities.accessEntityId,
    })
    .from(libraryFiles)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, libraryFiles.organizationId),
        eq(entities.entityId, libraryFiles.entityId),
      ),
    )
    .where(
      and(
        eq(libraryFiles.organizationId, ctx.scope.organizationId),
        inArray(libraryFiles.storedFileId, fileIds),
        isNull(entities.deletedAt),
      ),
    );
  for (const row of rows)
    ctx.effects.hint(
      recordHint(ctx.scope.organizationId, { ...row, entityType: "file" }, ["related"]),
    );
}
