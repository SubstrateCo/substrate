import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { MemoryEntry } from "@substrate/contracts/agent-work";
import { memoryScopeKey } from "@substrate/contracts/agent-work";

import { memoryContextTokens, memoryTokens } from "../runtime/memory/budget.ts";
import { z } from "zod";

const cursorSchema = z.strictObject({ id: z.uuid(), offset: z.number().int().min(0).max(2000) });
const cursorFor = (id: string, offset = 0) =>
  Buffer.from(JSON.stringify({ id, offset })).toString("base64url");

type SearchMemoryInput = z.infer<typeof mcpTools.search_memory.input>;

export function searchMemory(entries: MemoryEntry[], input: SearchMemoryInput) {
  const cursor = input.cursor
    ? cursorSchema.parse(JSON.parse(Buffer.from(input.cursor, "base64url").toString()))
    : null;
  const terms = input.query?.trim().toLocaleLowerCase().split(/\s+/) ?? [];
  const matching = entries
    .filter(
      (entry) =>
        (!input.id || entry.id === input.id) &&
        (!input.scope || memoryScopeKey(entry.scope) === memoryScopeKey(input.scope)) &&
        terms.every((term) => entry.text.toLocaleLowerCase().includes(term)) &&
        (!cursor || entry.id >= cursor.id),
    )
    .sort((a, b) => {
      if (a.id === b.id) return 0;
      return a.id < b.id ? -1 : 1;
    });
  const selected: (Pick<MemoryEntry, "id" | "scope" | "text" | "expiresAt" | "originPrivate"> & {
    offset: number;
    complete: boolean;
  })[] = [];
  const fits = (candidate: (typeof selected)[number], nextCursor: string | null) =>
    memoryTokens(
      JSON.stringify({
        success: true,
        data: { entries: [...selected, candidate], nextCursor },
      }),
    ) <= memoryContextTokens;
  for (const entry of matching) {
    const { id, scope, text, expiresAt, originPrivate } = entry;
    const offset = cursor?.id === id ? cursor.offset : 0;
    const points = Array.from(text);
    const candidate = {
      id,
      scope,
      text: points.slice(offset).join(""),
      expiresAt,
      originPrivate,
      offset,
      complete: true,
    };
    // Reserve a continuation cursor even if this happens to be the final entry.
    if (fits(candidate, cursorFor(id))) {
      selected.push(candidate);
      continue;
    }
    if (selected.length) return { entries: selected, nextCursor: cursorFor(id, offset) };
    // A single Unicode-heavy entry can exceed the page budget. Return a complete text slice,
    // never skip the entry or cut a surrogate pair.
    let low = 0;
    let high = points.length - offset;
    while (low < high) {
      const length = Math.ceil((low + high) / 2);
      const part = {
        ...candidate,
        text: points.slice(offset, offset + length).join(""),
        complete: false,
      };
      if (fits(part, cursorFor(id, offset + length))) low = length;
      else high = length - 1;
    }
    if (!low) throw new Error("Memory entry metadata exceeds the retrieval budget.");
    return {
      entries: [
        { ...candidate, text: points.slice(offset, offset + low).join(""), complete: false },
      ],
      nextCursor: cursorFor(id, offset + low),
    };
  }
  return { entries: selected, nextCursor: null };
}
