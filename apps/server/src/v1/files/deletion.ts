import { previewObjectKey } from "@substrate/database/storage";

import type { ObjectStorage } from "../../storage/types";

export function createFileDeletionService(deps: {
  storage: Pick<ObjectStorage, "removeMany">;
  repository: { forgetCandidates(keys: string[]): Promise<void> };
}) {
  return {
    async remove(keys: string[]) {
      if (!keys.length) return [];
      const removed = new Set(
        await deps.storage.removeMany(keys.flatMap((key) => [key, previewObjectKey(key)])),
      );
      const done = keys.filter((key) => removed.has(key) && removed.has(previewObjectKey(key)));
      await deps.repository.forgetCandidates(done);
      return done;
    },
  };
}

export type FileDeletionService = ReturnType<typeof createFileDeletionService>;
