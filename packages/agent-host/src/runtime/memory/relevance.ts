import type { EnvelopeItem, MemoryEntry } from "@substrate/contracts/agent-work";

const stopWords = new Set(
  "a an and are as at be by can do for from has have how i if in is it me my of on or our that the their this to was we were what when where which who why will with would you your".split(
    " ",
  ),
);

function terms(text: string) {
  return new Set(
    (text.toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []).filter(
      (term) => term.length > 1 && !stopWords.has(term),
    ),
  );
}

export function memoryQuery(items: readonly EnvelopeItem[]) {
  const current = items.filter((item) => item.source !== "thread_context");
  const owner = current.filter((item) => item.authorKind === "owner");
  return (owner.length ? owner : current).map((item) => item.body).join("\n");
}

/** Lexical relevance only: a matching term never changes scope, privacy or authority. */
export function memoryRelevance(entries: readonly MemoryEntry[], query: string) {
  const wanted = terms(query);
  return new Map(
    entries.map((entry) => {
      const found = terms(entry.text);
      return [entry.id, [...wanted].filter((term) => found.has(term)).length];
    }),
  );
}
