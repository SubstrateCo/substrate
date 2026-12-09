import { isForeignKeyViolation } from "../../errors";
import type { Database } from "../executor";
import { releaseStorage } from "./quota";
import { fileUploads, storedFiles, storageCandidates } from "./schema";
import { and, eq, inArray, lt, not, notExists, sql, type SQL } from "drizzle-orm";

const batchSize = 100;
// Each prune batch is its own short transaction; the cap bounds one cleanup run.
const maxPruneBatches = 20;

export function createStorageCleanup(db: Database, fileReferences: SQL) {
  async function pruneBatch(before: Date) {
    const prune = db.transaction(async (tx) => {
      const unused = () => and(not(fileReferences), lt(storedFiles.createdAt, before));
      const published = sql`coalesce(${storedFiles.publishedAt}, '-infinity'::timestamptz)`;
      const batch = tx
        .select({ id: storedFiles.id, published })
        .from(storedFiles)
        .where(unused())
        .limit(batchSize);
      const deleted = await tx
        .delete(storedFiles)
        .where(and(sql`(${storedFiles.id}, ${published}) IN (${batch})`, unused()))
        .returning();
      if (!deleted.length) return 0;
      await releaseStorage(tx, deleted);
      await tx
        .insert(storageCandidates)
        .values(deleted.map((file) => ({ objectKey: file.objectKey })))
        .onConflictDoNothing();
      const ids = deleted.map((file) => file.id);
      await tx
        .update(fileUploads)
        .set({ deletedAt: new Date() })
        .where(inArray(fileUploads.id, ids));
      return deleted.length;
    });
    // A file attached while this batch ran keeps its row; the next run looks again.
    return prune.catch((error: Error) => {
      if (!isForeignKeyViolation(error)) throw error;
      return 0;
    });
  }
  return {
    async cleanupCandidates(before: Date) {
      return db
        .select({ objectKey: storageCandidates.objectKey })
        .from(storageCandidates)
        .where(
          and(
            lt(storageCandidates.createdAt, before),
            notExists(
              db
                .select({ id: storedFiles.id })
                .from(storedFiles)
                .where(eq(storedFiles.objectKey, storageCandidates.objectKey)),
            ),
          ),
        )
        .limit(batchSize);
    },
    async pruneUnusedFiles(before: Date) {
      for (let batch = 0; batch < maxPruneBatches; batch++)
        if ((await pruneBatch(before)) < batchSize) return;
    },
    async forgetCandidates(objectKeys: string[]) {
      if (objectKeys.length)
        await db.delete(storageCandidates).where(inArray(storageCandidates.objectKey, objectKeys));
    },
    async expiredUploads(before: Date) {
      return db
        .select({ id: fileUploads.id, temporaryKey: fileUploads.temporaryKey })
        .from(fileUploads)
        .where(lt(fileUploads.expiresAt, before))
        .limit(batchSize);
    },
    async forgetUploads(ids: string[]) {
      if (ids.length) await db.delete(fileUploads).where(inArray(fileUploads.id, ids));
    },
  };
}
