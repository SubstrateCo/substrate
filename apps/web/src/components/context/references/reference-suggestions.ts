import type { ContextSearchKind } from "@substrate/contracts/context/input";
import type { ReferenceKind } from "@substrate/contracts/messaging/references";

export function narrowedSuggestions<T extends { kind: ContextSearchKind; title: string }>(
  rows: readonly T[] | undefined,
  kinds: readonly ReferenceKind[],
  query: string,
): T[] | undefined {
  if (!rows) return undefined;
  const text = query.trim().toLowerCase();
  return rows.filter(
    (row) => kinds.some((kind) => kind === row.kind) && row.title.toLowerCase().includes(text),
  );
}
