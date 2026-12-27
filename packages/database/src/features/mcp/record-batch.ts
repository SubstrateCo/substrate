import type { RecordBatchReturning } from "@substrate/contracts/agent-tools/tools";

/** The MCP transaction owns the entire batch, including its one request receipt. */
export async function runRecordBatch<Input, Detail>(
  items: readonly Input[],
  writeItem: (item: Input) => Promise<Detail>,
  getId: (detail: Detail, input: Input) => string,
) {
  const records = [];
  for (const item of items) {
    const detail = await writeItem(item);
    records.push({ recordId: getId(detail, item), detail });
  }
  return { records };
}

/** Moves and parent changes can affect earlier items. Read their final state after all writes. */
export async function writeThenReadBatch<Input, Detail>(
  items: readonly Input[],
  write: (item: Input) => Promise<string>,
  read: (recordId: string, item: Input) => Promise<Detail>,
  returning?: RecordBatchReturning,
): Promise<{ records: { recordId: string; detail: Detail }[]; recordIds?: string[] }> {
  const written = [];
  for (const item of items) written.push({ recordId: await write(item), item });
  if (returning === "ids")
    return { records: [], recordIds: written.map(({ recordId }) => recordId) };
  return runRecordBatch(
    written,
    ({ recordId, item }) => read(recordId, item),
    (_, { recordId }) => recordId,
  );
}
