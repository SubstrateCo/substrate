import type { InboxSource } from "@substrate/contracts/inbox-zero";

export function addInboxSource(sources: InboxSource[], source: InboxSource) {
  if (source.kind === "tasks" && source.projectId) {
    const all = sources.findIndex((item) => item.kind === "tasks" && !item.projectId);
    if (all >= 0) return sources.toSpliced(all, 0, source);
  }
  return [...sources, source];
}

export function moveInboxSource(sources: InboxSource[], id: string, direction: -1 | 1) {
  const from = sources.findIndex((source) => source.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= sources.length) return sources;
  const next = [...sources];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

export function inboxSourceErrors(source: InboxSource, sources: InboxSource[] = []) {
  let name: string | undefined;
  if (!source.name.trim()) name = "Enter a source name.";
  else if (source.name.trim().length > 80) name = "Use 80 characters or fewer.";
  const duplicate = sources.some(
    (item) =>
      item.id !== source.id &&
      item.kind === source.kind &&
      (item.kind === "tasks" && source.kind === "tasks"
        ? item.projectId === source.projectId
        : item.kind === "channel" &&
          source.kind === "channel" &&
          item.conversationId === source.conversationId),
  );
  return {
    name,
    conversation:
      source.kind === "channel" && !source.conversationId ? "Choose a channel." : undefined,
    scope: duplicate
      ? "This source is already included. Edit the existing source instead."
      : undefined,
  };
}
