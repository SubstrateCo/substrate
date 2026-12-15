import type { LocalToolName } from "@substrate/contracts/agent-tools/tools";

import type { LocalToolTurn } from "./local-tools.ts";

/** Discovery mirrors local execution rules; the live-turn checks still enforce them. */
export function availableLocalTools(live: LocalToolTurn): LocalToolName[] {
  if (live.session.kind === "memory") return ["update_memory"];
  if (live.handoff) return ["save_handoff"];
  if (live.kind !== "unattended" && !live.isolated)
    return ["search_memory", "remember", "forget", "save_handoff"];
  const tools: LocalToolName[] = ["search_memory", "remember", "forget"];
  return tools;
}
