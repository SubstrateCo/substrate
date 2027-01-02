export function unreadRepliesByThread(threadIds: readonly string[], openThreadId?: string) {
  const counts = new Map<string, number>();
  for (const id of threadIds) if (id !== openThreadId) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
