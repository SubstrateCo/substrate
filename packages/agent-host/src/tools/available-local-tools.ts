import type { LocalToolName } from "@substrate/contracts/agent-tools/tools";

import type { LocalToolTurn } from "./local-tools.ts";

/** Discovery mirrors local execution rules; the live-turn checks still enforce them. */
export function availableLocalTools(live: LocalToolTurn): LocalToolName[] {
  if (live.session.kind === "memory") return ["update_memory"];
  if (live.kind !== "unattended" && !live.isolated)
    return ["search_memory", "remember", "forget", "save_handoff"];
  const tools: LocalToolName[] = [];
  if (live.ownerRecovery === true && live.kind === "interactive") tools.push("search_memory");
  if (
    live.items?.some(
      ({ sourceRef }) =>
        sourceRef.source === "subscription_event" || sourceRef.source === "routine",
    )
  )
    tools.push("remember");
  if (live.handoff) tools.push("save_handoff");
  return tools;
}
