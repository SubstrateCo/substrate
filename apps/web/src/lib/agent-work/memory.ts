import {
  memoryLimits,
  memoryScopeKey,
  type MemoryEntry,
  type MemoryScope,
} from "@substrate/contracts/agent-work";

export function memoryInScope(entries: readonly MemoryEntry[], scope: MemoryScope) {
  const key = memoryScopeKey(scope);
  return entries.filter((entry) => memoryScopeKey(entry.scope) === key);
}

export function memoryTextLimit(scope: MemoryScope) {
  return scope.kind === "profile" || scope.kind === "notes"
    ? memoryLimits.shortEntryChars
    : memoryLimits.scopedEntryChars;
}

export function memoryEditError(entry: MemoryEntry, text: string, entries: readonly MemoryEntry[]) {
  const value = text.trim();
  if (!value) return "Enter a memory.";
  const limit = memoryTextLimit(entry.scope);
  if (value.length > limit) return `Use ${limit.toLocaleString("en-US")} characters or fewer.`;
  if (entry.scope.kind === "notes") return undefined;
  const cap = entry.scope.kind === "profile" ? memoryLimits.profileChars : memoryLimits.scopedChars;
  const used = entries
    .filter(
      (item) => item.id !== entry.id && memoryScopeKey(item.scope) === memoryScopeKey(entry.scope),
    )
    .reduce((total, item) => total + item.text.length, 0);
  if (used + value.length > cap)
    return `This group can hold ${cap.toLocaleString("en-US")} characters. Shorten or delete other entries first.`;
  return undefined;
}
