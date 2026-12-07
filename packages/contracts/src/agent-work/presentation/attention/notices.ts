import type { AttentionEntry } from "./inbox";
import { attentionAgent } from "./inbox";

export function attentionNotices(entries: readonly AttentionEntry[], visible: ReadonlySet<string>) {
  // Not `Map.groupBy`: the native app's engine, Hermes, does not have it.
  const groups = new Map<string, AttentionEntry[]>();
  for (const entry of entries) {
    if (visible.has(entry.id)) continue;
    const id = attentionAgent(entry).id;
    groups.set(id, [...(groups.get(id) ?? []), entry]);
  }
  return [...groups.values()].map((entries) => ({ agent: attentionAgent(entries[0]!), entries }));
}

export function attentionNoticeLabel(entries: readonly AttentionEntry[]) {
  if (entries.length > 1) return `${entries.length} decisions`;
  if (entries[0]?.group === "Questions") return "Needs your answer";
  if (entries[0]?.group === "Approvals") return "Needs your approval";
  return "Needs you";
}
