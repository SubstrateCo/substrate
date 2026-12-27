import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { createFolder, saveFile, updateFileRecord } from "@substrate/contracts/files/library";

import type { RepositoryContext } from "../../core/repository-context";
import { writeLibraryBatch } from "../files/library/batch";
import { libraryRepository } from "../files/library/library";

export function mcpFileLibraryTools(ctx: RepositoryContext) {
  const read = (tx: RepositoryContext, id: string) => libraryRepository(tx).get(id);
  return {
    create(input: McpInput<"create_folder">) {
      if (!input.records) return libraryRepository(ctx).createFolder(createFolder.parse(input));
      return writeLibraryBatch(
        ctx,
        "create_folder",
        input.requestId,
        input.records,
        (tx, item, requestId) =>
          libraryRepository(tx).createFolder(createFolder.parse({ ...item, requestId })),
        read,
      );
    },
    save(input: McpInput<"save_file">) {
      if (!input.records) return libraryRepository(ctx).save(saveFile.parse(input));
      return writeLibraryBatch(
        ctx,
        "save_file",
        input.requestId,
        input.records,
        (tx, item, requestId) => libraryRepository(tx).save(saveFile.parse({ ...item, requestId })),
        read,
      );
    },
    update(input: McpInput<"update_file_record">) {
      if (!input.updates) return libraryRepository(ctx).update(updateFileRecord.parse(input));
      return writeLibraryBatch(
        ctx,
        "update_file_record",
        input.requestId,
        input.updates,
        (tx, item, requestId) =>
          libraryRepository(tx).update(updateFileRecord.parse({ ...item, requestId })),
        read,
      );
    },
  };
}
