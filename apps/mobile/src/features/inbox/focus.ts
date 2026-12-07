import type { AgentStatusView } from "@substrate/contracts/agent-work";
import {
  attentionEntries,
  type AttentionEntry,
} from "@substrate/contracts/agent-work/presentation/attention/inbox";
import { needsYouAgentsShown } from "@substrate/contracts/agent-work/presentation/attention/needs-you-agents";
import { focusItemId } from "@substrate/contracts/notifications/inbox";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { inboxQueries } from "./queries";
import type { FocusInvitation, FocusRoutine, FocusWork } from "./requests";
import { agentStatusOptions } from "@/features/agent-work/queries";
import { useRealtimeLive } from "@/features/presence/use-presence";
import type { QueryScope } from "@/queries/keys";
import { needsYouOptions } from "@/queries/workspace/options";

/** A Focus row with a detail screen. Messages for you open their source instead. */
export type FocusItem =
  | { kind: "decision"; entry: AttentionEntry }
  | { kind: "routine"; routine: FocusRoutine }
  | { kind: "work"; work: FocusWork }
  | { kind: "invitation"; invitation: FocusInvitation };

/** The Focus view's rows: decisions, routines, messages for you, due work and invitations. */
export function useFocus(scope: QueryScope) {
  const needsYou = useQuery(needsYouOptions(scope));
  const status = useQuery(agentStatusOptions(scope, useRealtimeLive()));
  const focus = useQuery(inboxQueries.focus(scope));
  // While the status list is fetching, the agent rows of its last settled read stay, so an agent
  // does not show both a request and a "stopped work" row.
  const [settledAgents, settle] = useState<readonly AgentStatusView[]>([]);
  const agents = needsYouAgentsShown(settledAgents, needsYou.data, status);
  if (agents.held !== settledAgents) settle(agents.held);
  const entries = attentionEntries(needsYou.data, agents.shown);
  const routines = focus.data?.routines ?? [];
  const work = focus.data?.work ?? [];
  const invitations = focus.data?.invitations ?? [];
  const items: FocusItem[] = [
    ...entries.map((entry) => ({ kind: "decision" as const, entry })),
    ...routines.map((routine) => ({ kind: "routine" as const, routine })),
    ...work.map((row) => ({ kind: "work" as const, work: row })),
    ...invitations.map((invitation) => ({ kind: "invitation" as const, invitation })),
  ];
  return {
    entries,
    routines,
    updates: focus.data?.updates ?? [],
    work,
    invitations,
    find: (id: string) => items.find((item) => focusItemId(item) === id),
    loading: needsYou.isPending || focus.isPending,
    // A failed refresh over loaded rows keeps them, so only rows that never loaded count.
    error: (needsYou.isError && !needsYou.data) || (focus.isError && !focus.data),
    refreshing: needsYou.isRefetching || focus.isRefetching,
    retry: () => Promise.all([needsYou.refetch(), focus.refetch()]),
  };
}
