import type { MemoryEntry } from "@substrate/contracts/agent-work";

import { memoryTokens } from "../runtime/memory/budget.ts";
import { searchMemory } from "./search-memory.ts";
import { expect, test } from "bun:test";

function entry(index: number, text: string): MemoryEntry {
  return {
    id: `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
    scope: { kind: "notes" },
    text,
    expiresAt: null,
    originTurnId: null,
    originConversationId: null,
    originThreadId: null,
    originPrivate: true,
    sources: [],
    createdAt: index,
    updatedAt: index,
  };
}

test("search returns complete entries in bounded pages without losing overflow entries", () => {
  const entries = Array.from({ length: 50 }, (_, index) =>
    entry(index, `${index} ${"<&".repeat(240)}`),
  );
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = searchMemory(entries, { cursor });
    expect(memoryTokens(JSON.stringify({ success: true, data: page }))).toBeLessThanOrEqual(4000);
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.entries.every((item) => item.originPrivate)).toBe(true);
    seen.push(...page.entries.map((item) => item.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(seen).toEqual(entries.map((item) => item.id));
});

test("query, scope and ID filters narrow stored memory without dropping the privacy marker", () => {
  const entries = [entry(1, "Waiting for Launch."), entry(2, "Waiting for draft.")];
  expect(searchMemory(entries, { query: "launch", scope: { kind: "notes" } }).entries).toEqual([
    expect.objectContaining({ id: entries[0]!.id, originPrivate: true }),
  ]);
  expect(searchMemory(entries, { scope: { kind: "profile" } }).entries).toEqual([]);
  expect(searchMemory(entries, { id: entries[1]!.id }).entries).toEqual([
    expect.objectContaining({ text: "Waiting for draft." }),
  ]);
});

test("multi-word recall matches every term regardless of order, case or whitespace", () => {
  const entries = [
    entry(1, "Acme renewal is waiting for legal approval."),
    entry(2, "Acme renewal is ready."),
    entry(3, "Legal approved the other renewal."),
  ];
  expect(searchMemory(entries, { query: " LEGAL \t acme " }).entries).toEqual([
    expect.objectContaining({ id: entries[0]!.id, text: entries[0]!.text }),
  ]);
  expect(
    searchMemory(entries, { query: "acme legal", scope: { kind: "profile" } }).entries,
  ).toEqual([]);
  expect(searchMemory(entries, { query: "acme legal", id: entries[1]!.id }).entries).toEqual([]);
});

test("multi-word recall keeps matching overflow entries across bounded pages", () => {
  const entries = Array.from({ length: 50 }, (_, index) =>
    entry(index, `Acme ${"<&".repeat(230)} legal`),
  );
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = searchMemory(entries, { query: "legal acme", cursor });
    expect(memoryTokens(JSON.stringify({ success: true, data: page }))).toBeLessThanOrEqual(4000);
    seen.push(...page.entries.map((item) => item.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(seen).toEqual(entries.map((item) => item.id));
});

test("an oversized Unicode entry continues across bounded pages without losing text", () => {
  const original = {
    // Control characters expand to six bytes in JSON. Put astral text at the page boundary.
    ...entry(1, "\u0001".repeat(1930) + "\u{10ffff}".repeat(35)),
    scope: { kind: "subscription" as const, id: crypto.randomUUID() },
  };
  let cursor: string | undefined;
  let text = "";
  let pages = 0;
  do {
    const page = searchMemory([original], { id: original.id, cursor });
    expect(memoryTokens(JSON.stringify({ success: true, data: page }))).toBeLessThanOrEqual(4000);
    const part = page.entries[0]!;
    expect(part.offset).toBe(Array.from(text).length);
    expect(part.complete).toBe(page.nextCursor === null);
    text += part.text;
    cursor = page.nextCursor ?? undefined;
    pages++;
  } while (cursor);
  expect(pages).toBeGreaterThan(1);
  expect(text).toBe(original.text);
});
