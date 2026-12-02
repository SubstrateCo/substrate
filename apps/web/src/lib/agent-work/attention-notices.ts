import type { AttentionEntry } from "./attention-inbox";
import { attentionAgent } from "./attention-inbox";

export function attentionNotices(entries: readonly AttentionEntry[], visible: ReadonlySet<string>) {
  const groups = Map.groupBy(
    entries.filter((entry) => !visible.has(entry.id)),
    (entry) => attentionAgent(entry).id,
  );
  return [...groups.values()].map((entries) => ({ agent: attentionAgent(entries[0]!), entries }));
}

export function attentionNoticeLabel(entries: readonly AttentionEntry[]) {
  if (entries.length > 1) return `${entries.length} decisions`;
  if (entries[0]?.group === "Questions") return "Needs your answer";
  if (entries[0]?.group === "Approvals") return "Needs your approval";
  return "Needs you";
}
