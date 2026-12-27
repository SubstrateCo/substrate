import type { Database } from "../executor";
import { releaseStorage } from "./quota";
import { fileUploads, storedFiles, storageCandidates } from "./schema";
import { and, eq, inArray, lt, not, notExists, type SQL } from "drizzle-orm";

const batchSize = 100;
// Each prune batch is its own short transaction; the cap bounds one cleanup run.
const maxPruneBatches = 20;

export function createStorageCleanup(db: Database, fileReferences: SQL) {
  async function pruneBatch(before: Date) {
    return db.transaction(async (tx) => {
      const unused = () => and(not(fileReferences), lt(storedFiles.createdAt, before));
      // Skip files being attached. Recheck references in a fresh snapshot after locking
      // so an attachment committed during selection is visible before the delete.
      const batch = await tx
        .select({ id: storedFiles.id })
        .from(storedFiles)
        .where(unused())
        .limit(batchSize)
        .for("update", { skipLocked: true });
      if (!batch.length) return 0;
      const deleted = await tx
        .delete(storedFiles)
        .where(
          and(
            inArray(
              storedFiles.id,
              batch.map((row) => row.id),
            ),
            unused(),
          ),
        )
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
