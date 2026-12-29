import type { RepositoryContext } from "../../../core/repository-context";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError } from "../../../errors";
import { libraryFiles } from "./library.schema";
import { and, eq } from "drizzle-orm";

/** The stored file of a readable file record, with its current record name. */
export async function readFileContent(ctx: RepositoryContext, recordId: string) {
  const { entity } = await ctx.requireAccess(recordId, "view", { type: "file" });
  const [row] = await ctx.db
    .select({ file: storedFiles })
    .from(libraryFiles)
    .innerJoin(storedFiles, eq(storedFiles.id, libraryFiles.storedFileId))
    .where(
      and(
        eq(libraryFiles.organizationId, ctx.scope.organizationId),
        eq(libraryFiles.entityId, recordId),
      ),
    );
  if (!row) throw new AccessDeniedError();
  return { ...row.file, name: entity.title };
}
