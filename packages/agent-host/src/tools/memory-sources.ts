import type {
  MemoryEntry,
  MemorySource,
  MemorySourceReference,
} from "@substrate/contracts/agent-work";

/** Bodies and attribute values are escaped by renderEnvelope; only host item tags match. */
export function ownerInputSources(envelope: string, turnId: string, privateSource: boolean) {
  const sources = new Map<string, MemorySource[]>();
  for (const match of envelope.matchAll(/\n<item\s([^>]*)>/g)) {
    const header = match[1]!;
    const value = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(header)?.[1];
    if (
      value("author_kind") !== "owner" ||
      !["owner_message", "thread_context", "answer"].includes(value("source") ?? "")
    )
      continue;
    const inputId = value("id");
    if (!inputId) continue;
    sources.set(`input:${inputId}`, [
      {
        inputId,
        memoryId: null,
        turnId,
        conversationId: value("conversation") ?? null,
        threadId: value("thread") ?? null,
        private: privateSource,
      },
    ]);
  }
  return sources;
}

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
