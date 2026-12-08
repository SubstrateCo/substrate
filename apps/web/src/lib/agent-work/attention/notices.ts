import { requestCannotRun } from "../requests/requests";
import type { AttentionEntry } from "./inbox";
import { attentionAgent } from "./inbox";

export function attentionNotices(entries: readonly AttentionEntry[], visible: ReadonlySet<string>) {
  const groups = Map.groupBy(
    entries.filter((entry) => !visible.has(entry.id)),
    (entry) => attentionAgent(entry).id,
  );
  return [...groups.values()].map((entries) => ({ agent: attentionAgent(entries[0]!), entries }));
}

export function attentionNoticeLabel(entries: readonly AttentionEntry[]) {
  if (entries.length > 1) return `${entries.length} decisions`;
  // A proposal that can no longer run asks for no approval: the owner only looks and dismisses it.
  if (entries[0]?.kind === "request" && requestCannotRun(entries[0].request)) return "Needs you";
  if (entries[0]?.group === "Questions") return "Needs your answer";
  if (entries[0]?.group === "Approvals") return "Needs your approval";
  return "Needs you";
}
