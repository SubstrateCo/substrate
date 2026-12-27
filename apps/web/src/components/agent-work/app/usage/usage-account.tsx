import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessBridge } from "@/lib/desktop/bridges";
import { homedAgentsOptions } from "@/queries/agent-work/bridge/local";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";

/** Native account details describe the current login only, never historical turns. */
export function UsageAccount({ harness, agentId }: { harness: HarnessKind; agentId: string }) {
  const { userId, organizationId } = useWorkspaceScope();
  const home = useQuery(homedAgentsOptions(userId, organizationId));
  const local = !!harnessBridge() && home.data?.some((agent) => agent.userAgentId === agentId);
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness),
    enabled: !!local,
  });
  if (!local || catalog.isError || catalog.data?.status !== "ready") return null;
  const accounts = catalog.data.auth?.accounts ?? [];
  const active = accounts.filter((account) => account.active !== false);
  const labels = active
    .filter((account) => active.length === 1 || account.active)
    .map((account) => account.email || account.name || account.label)
    .filter(Boolean);
  if (!labels.length) return null;
  const label = `Signed in: ${labels.join(", ")}`;
  return (
    <span className="min-w-0 truncate text-xs text-muted-foreground" title={label}>
      {label}
    </span>
  );
}
