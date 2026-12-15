import { memoryLimits, type MemoryEntry, type MemoryScope } from "@substrate/contracts/agent-work";

import { memoryInScope, memoryEditError, memoryTextLimit } from "./memory";
import { expect, test } from "bun:test";

const entry = (id: string, scope: MemoryScope, text = "Keep replies short."): MemoryEntry => ({
  id,
  scope,
  text,
  expiresAt: null,
  originTurnId: null,
  originConversationId: null,
  originThreadId: null,
  originPrivate: false,
  sources: [],
  createdAt: 1,
  updatedAt: 1,
});

test("each agent tab shows only its own memory scope, including the exact routine or subscription", () => {
  const entries = [
    entry("r", { kind: "routine", id: "r1" }),
    entry("s", { kind: "subscription", id: "s1" }),
    entry("n", { kind: "notes" }),
    entry("p", { kind: "profile" }),
    entry("s2", { kind: "subscription", id: "gone" }),
    entry("p2", { kind: "profile" }),
    entry("r2", { kind: "routine", id: "gone" }),
  ];
  const ids = (scope: MemoryScope) => memoryInScope(entries, scope).map((item) => item.id);
  expect(ids({ kind: "profile" })).toEqual(["p", "p2"]);
  expect(ids({ kind: "notes" })).toEqual(["n"]);
  expect(ids({ kind: "routine", id: "r1" })).toEqual(["r"]);
  expect(ids({ kind: "subscription", id: "s1" })).toEqual(["s"]);
  expect(ids({ kind: "routine", id: "gone" })).toEqual(["r2"]);
  expect(ids({ kind: "subscription", id: "gone" })).toEqual(["s2"]);
  expect(ids({ kind: "routine", id: "missing" })).toEqual([]);
});

test("edits require text and use the shared per-entry caps", () => {
  const profile = entry("p", { kind: "profile" });
  const notes = entry("n", { kind: "notes" });
  const scoped = entry("s", { kind: "subscription", id: "s1" });
  expect(memoryEditError(profile, " \n ", [])).toBe("Enter a memory.");
  for (const item of [profile, notes, scoped, entry("r", { kind: "routine", id: "r1" })]) {
    const limit = memoryTextLimit(item.scope);
    expect(memoryEditError(item, "x".repeat(limit), [])).toBeUndefined();
    expect(memoryEditError(item, "x".repeat(limit + 1), [])).toContain("characters or fewer");
  }
  expect(memoryTextLimit(notes.scope)).toBe(memoryLimits.shortEntryChars);
  expect(memoryTextLimit(scoped.scope)).toBe(memoryLimits.scopedEntryChars);
});

test("replacement counts only other entries in its own group toward the total cap", () => {
  for (const scope of [
    { kind: "profile" },
    { kind: "subscription", id: "s1" },
    { kind: "routine", id: "r1" },
  ] satisfies MemoryScope[]) {
    const target = entry("edit", scope, "old");
    const cap = scope.kind === "profile" ? memoryLimits.profileChars : memoryLimits.scopedChars;
    const entries = [
      target,
      entry("other", scope, "x".repeat(cap - 5)),
      entry("unrelated", { kind: "notes" }, "unrelated"),
    ];
    expect(memoryEditError(target, " 12345 ", entries)).toBeUndefined();
    expect(memoryEditError(target, "123456", entries)).toContain("Shorten or delete");
  }
});
