import type { RecordBatchReturning } from "@substrate/contracts/agent-tools/tools";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import type { RepositoryContext } from "../../../core/repository-context";
import { requestFingerprint } from "../../../core/requests/once";

/** Separate item receipts must never overwrite the enclosing tool call's receipt. */
function itemRequestId(tool: string, requestId: string, index: number) {
  const hex = requestFingerprint({ tool, requestId, index });
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The transaction includes every item, receipt, activity and final authorized projection. */
export function writeLibraryBatch<Input>(
  ctx: RepositoryContext,
  tool: string,
  requestId: string,
  items: readonly Input[],
  write: (tx: RepositoryContext, item: Input, requestId: string) => Promise<LibraryRecord>,
  read: (tx: RepositoryContext, recordId: string) => Promise<LibraryRecord>,
  returning?: RecordBatchReturning,
) {
  return ctx.transaction(async (tx) => {
    const ids: string[] = [];
    for (const [index, item] of items.entries())
      ids.push((await write(tx, item, itemRequestId(tool, requestId, index))).entityId);
    if (returning === "ids") return { records: [], recordIds: ids };
    const records = [];
    for (const recordId of ids) records.push({ recordId, detail: await read(tx, recordId) });
    return { records };
  });
}
