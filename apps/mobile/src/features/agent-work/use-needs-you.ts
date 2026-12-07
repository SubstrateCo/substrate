import type { AgentStatusView } from "@substrate/contracts/agent-work";
import {
  attentionEntries,
  type AttentionEntry,
} from "@substrate/contracts/agent-work/presentation/attention/inbox";
import { needsYouAgentsShown } from "@substrate/contracts/agent-work/presentation/attention/needs-you-agents";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { agentStatusOptions } from "./queries";
import { useRealtimeLive } from "@/features/presence/use-presence";
import type { QueryScope } from "@/queries/keys";
import { needsYouOptions } from "@/queries/workspace/options";

/**
 * Needs you with its agent entries. While the status list refetches, the agent entries of the
 * last time it settled stay, so no agent shows both a request and a stopped-work entry.
 */
export function useNeedsYou(scope: QueryScope, { statusEnabled = true } = {}) {
  const needsYou = useQuery(needsYouOptions(scope));
  const statuses = useQuery({
    ...agentStatusOptions(scope, useRealtimeLive()),
    enabled: statusEnabled,
  });
  const [held, setHeld] = useState<readonly AgentStatusView[]>([]);
  const next = needsYouAgentsShown(held, needsYou.data, statuses);
  if (next.held !== held) setHeld(next.held);
  const entries: AttentionEntry[] = attentionEntries(needsYou.data, next.shown);
  return { needsYou, statuses, agents: next.shown, entries };
}
