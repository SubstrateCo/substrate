import type {
  MemoryEntry,
  MemorySource,
  MemorySourceReference,
} from "@substrate/contracts/agent-work";

/** Snapshot sources before a review can replace or remove the entries it read. */
export function memorySources(entries: readonly MemoryEntry[]) {
  return new Map<string, MemorySource[]>(
    entries.map((entry) => [
      `memory:${entry.id}`,
      [
        ...entry.sources,
        {
          memoryId: entry.id,
          turnId: entry.originTurnId,
          conversationId: entry.originConversationId,
          threadId: entry.originThreadId,
          private: entry.originPrivate,
        },
      ],
    ]),
  );
}

export function resolveMemorySources(
  references: readonly MemorySourceReference[] | undefined,
  available: ReadonlyMap<string, readonly MemorySource[]>,
  required: boolean,
) {
  if (!references?.length) {
    if (required)
      throw new Error("Name at least one memory or transcript turn from this review in sources.");
    return undefined;
  }
  return references.flatMap((reference) => {
    const sources = available.get(`${reference.kind}:${reference.id}`);
    if (!sources)
      throw new Error(
        "Memory source is not available here. Use an entry or turn shown in this input.",
      );
    return [...sources];
  });
}
