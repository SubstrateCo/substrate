import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { createFolder, saveFile } from "@substrate/contracts/files/library";

import type { RepositoryContext } from "../../core/repository-context";
import { writeLibraryBatch } from "../files/library/batch";
import { libraryRepository } from "../files/library/library";

export function mcpFileLibraryTools(ctx: RepositoryContext) {
  const read = (tx: RepositoryContext, id: string) => libraryRepository(tx).get(id);
  return {
    create(input: McpInput<"create_folders">) {
      const { returning, records, ...single } = input;
      return writeLibraryBatch(
        ctx,
        "create_folders",
        input.requestId,
        records ?? [createFolder.parse(single)],
        (tx, item, requestId) => libraryRepository(tx).createFolder({ ...item, requestId }),
        read,
        returning,
      );
    },
    save(input: McpInput<"create_files">) {
      const { returning, records, ...single } = input;
      return writeLibraryBatch(
        ctx,
        "create_files",
        input.requestId,
        records ?? [saveFile.parse(single)],
        (tx, item, requestId) => libraryRepository(tx).save({ ...item, requestId }),
        read,
        returning,
      );
    },
    update(input: McpInput<"update_file_records">) {
      const updates =
        input.updates ??
        (input.recordIds ?? [input.recordId!]).map((recordId) => ({
          recordId,
          changes: input.changes!,
        }));
      return writeLibraryBatch(
        ctx,
        "update_file_records",
        input.requestId,
        updates,
        (tx, item, requestId) =>
          libraryRepository(tx).update({
            recordId: item.recordId,
            ...item.changes,
            confirmAccessChange: item.changes.confirmAccessChange ?? false,
            requestId,
          }),
        read,
        input.returning,
      );
    },
  };
}
