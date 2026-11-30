import type { AttentionEntry } from "./attention-inbox";
import { attentionAgent } from "./attention-inbox";

export function attentionNotices(entries: readonly AttentionEntry[], visible: ReadonlySet<string>) {
  const groups = new Map<
    string,
    { agent: ReturnType<typeof attentionAgent>; entries: AttentionEntry[] }
  >();
  for (const entry of entries) {
    if (visible.has(entry.id)) continue;
    const agent = attentionAgent(entry);
    const group = groups.get(agent.id);
    if (group) group.entries.push(entry);
    else groups.set(agent.id, { agent, entries: [entry] });
  }
  return [...groups.values()];
}

export function attentionNoticeLabel(entries: readonly AttentionEntry[]) {
  if (entries.length > 1) return `${entries.length} decisions`;
  if (entries[0]?.group === "Questions") return "Needs your answer";
  if (entries[0]?.group === "Approvals") return "Needs your approval";
  return "Needs you";
}
