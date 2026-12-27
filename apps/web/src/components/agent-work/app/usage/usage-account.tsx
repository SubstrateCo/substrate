import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { homedAgentsOptions } from "@/queries/agent-work/bridge/local";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { useHarnessTarget } from "@/queries/device/harness";

/** Native account details describe the current login only, never historical turns. */
export function UsageAccount({
  harness,
  agentId,
  deviceId,
}: {
  harness: HarnessKind;
  agentId: string;
  deviceId?: string;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useHarnessTarget(organizationId, agentId, true, deviceId);
  const home = useQuery(homedAgentsOptions(userId, organizationId, target.deviceId));
  const homed = target.available && home.data?.some((agent) => agent.userAgentId === agentId);
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness, agentId, target.deviceId),
    enabled: !!homed,
  });
  if (!homed || catalog.isError || catalog.data?.status !== "ready") return null;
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
