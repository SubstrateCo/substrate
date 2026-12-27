import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { createFolder, saveFile, updateFileRecord } from "@substrate/contracts/files/library";

import type { RepositoryContext } from "../../core/repository-context";
import { writeLibraryBatch } from "../files/library/batch";
import { libraryRepository } from "../files/library/library";

export function mcpFileLibraryTools(ctx: RepositoryContext) {
  const read = (tx: RepositoryContext, id: string) => libraryRepository(tx).get(id);
  return {
    create(input: McpInput<"create_folder">) {
      const { returning, records, ...single } = input;
      return writeLibraryBatch(
        ctx,
        "create_folder",
        input.requestId,
        records ?? [createFolder.parse(single)],
        (tx, item, requestId) =>
          libraryRepository(tx).createFolder(createFolder.parse({ ...item, requestId })),
        read,
        returning,
      );
    },
    save(input: McpInput<"save_file">) {
      const { returning, records, ...single } = input;
      return writeLibraryBatch(
        ctx,
        "save_file",
        input.requestId,
        records ?? [saveFile.parse(single)],
        (tx, item, requestId) => libraryRepository(tx).save(saveFile.parse({ ...item, requestId })),
        read,
        returning,
      );
    },
    update(input: McpInput<"update_file_record">) {
      const updates =
        input.updates ??
        (input.recordIds ?? [input.recordId!]).map((recordId) => ({
          recordId,
          changes: input.changes!,
        }));
      return writeLibraryBatch(
        ctx,
        "update_file_record",
        input.requestId,
        updates,
        (tx, item, requestId) =>
          libraryRepository(tx).update(
            updateFileRecord.parse({ recordId: item.recordId, ...item.changes, requestId }),
          ),
        read,
        input.returning,
      );
    },
  };
}
