import { fileEntryName } from "@substrate/contracts/files/library";

import type { RepositoryContext } from "../../../core/repository-context";
import { storedFiles } from "../../../core/storage/schema";
import { recordActivity } from "../../activity/activity";
import { libraryFiles } from "./library.schema";
import { and, eq, inArray } from "drizzle-orm";

/** Index newly published uploads in their uploader's private Files, without copying bytes. */
export async function createAttachmentFiles(ctx: RepositoryContext, fileIds: string[]) {
  if (!fileIds.length) return [];
  const files = await ctx.db
    .select({ id: storedFiles.id, filename: storedFiles.filename })
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.organizationId, ctx.scope.organizationId),
        inArray(storedFiles.id, fileIds),
      ),
    );
  const records = [];
  for (const file of files) {
    // Upload names need not be valid folder entry names. Indexing must not reject a message.
    const name = file.filename
      // oxlint-disable-next-line no-control-regex -- Strip the characters forbidden in library names.
      .replace(/[\\/\u0000-\u001f]/g, "_")
      .trim()
      .slice(0, 255);
    const entity = await ctx.createEntity("file", {
      title: fileEntryName.parse(!name || name === "." || name === ".." ? "Attachment" : name),
    });
    await ctx.db.insert(libraryFiles).values({
      organizationId: ctx.scope.organizationId,
      entityId: entity.entityId,
      storedFileId: file.id,
    });
    await recordActivity(ctx, { entityId: entity.entityId, action: "created" }, entity);
    records.push({ ...entity, entityType: "file" as const });
  }
  return records;
}
