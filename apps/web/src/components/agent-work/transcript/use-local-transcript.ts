import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";

import {
  homedAgentsOptions,
  localWorkEnabled,
  turnRunsOptions,
} from "@/queries/agent-work/bridge/local";

export function useLocalTranscript(
  userId: string,
  organizationId: string,
  turn?: AgentWorkTurnView,
) {
  const enabled = localWorkEnabled(userId) && !!turn?.placeVisible;
  const homed = useQuery({ ...homedAgentsOptions(userId, organizationId), enabled });
  const home = homed.data?.some((agent) => agent.userAgentId === turn?.userAgentId);
  const runs = useQuery({
    ...turnRunsOptions(userId, organizationId, turn?.id ?? ""),
    enabled: enabled && !home && !homed.isPending,
  });
  if (!turn) return undefined;
  if (!enabled) return false;
  if (home || runs.data?.length) return true;
  if (homed.isPending || runs.isPending) return undefined;
  return false;
}
