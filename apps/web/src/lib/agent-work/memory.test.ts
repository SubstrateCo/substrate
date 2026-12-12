import { memoryLimits, type MemoryEntry, type MemoryScope } from "@substrate/contracts/agent-work";

import { groupMemories, memoryEditError, memoryTextLimit } from "./memory";
import { hiddenSubscriptionRecord } from "./subscriptions/subscriptions";
import { subscription } from "./test-support";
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

test("groups profile and notes first, then separate subscription and routine scopes", () => {
  const entries = [
    entry("r", { kind: "routine", id: "r1" }),
    entry("s", { kind: "subscription", id: "s1" }),
    entry("n", { kind: "notes" }),
    entry("p", { kind: "profile" }),
    entry("s2", { kind: "subscription", id: "gone" }),
    entry("p2", { kind: "profile" }),
    entry("r2", { kind: "routine", id: "gone" }),
  ];
  expect(
    groupMemories(entries, [subscription({ id: "s1" })], [{ id: "r1", name: "Weekly review" }]).map(
      (group) => [group.title, group.entries.map((item) => item.id)],
    ),
  ).toEqual([
    ["Profile", ["p", "p2"]],
    ["Notes", ["n"]],
    ["Subscription: Launch plan", ["s"]],
    ["Subscription", ["s2"]],
    ["Routine: Weekly review", ["r"]],
    ["Routine", ["r2"]],
  ]);
  expect(groupMemories([], [], [])).toEqual([]);
});

test("memory titles read each subscription and routine ID at most once", () => {
  let reads = 0;
  const ids = Array.from({ length: 100 }, (_, i) => String(i));
  const records = ids.map((id) => ({
    ...subscription({ id }),
    name: `Review ${id}`,
    get id() {
      reads++;
      return id;
    },
  }));
  const entries = ids.flatMap((id) => [
    entry(`s${id}`, { kind: "subscription", id }),
    entry(`r${id}`, { kind: "routine", id }),
  ]);
  const groups = groupMemories(entries, records, records);
  expect(groups.map((group) => group.title)).toEqual([
    ...ids.map(() => "Subscription: Launch plan"),
    ...ids.map((id) => `Routine: Review ${id}`),
  ]);
  expect(reads).toBeLessThanOrEqual(records.length * 2);
});

test("subscription labels preserve the HTTP view's access redaction", () => {
  const groups = groupMemories(
    [entry("s", { kind: "subscription", id: "s1" })],
    [subscription({ id: "s1", scopeRecord: { id: "hidden", entityType: "task", title: null } })],
    [],
  );
  expect(groups[0]?.title).toBe(`Subscription: ${hiddenSubscriptionRecord}`);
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
