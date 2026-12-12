import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessOptions } from "@/lib/agents/harness/harness-meta";
import { harnessReadiness, type HarnessReadiness } from "@/lib/agents/harness/harness-readiness";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { harnessStatusQueryOptions, useHarnessRecheck } from "@/queries/agents/harness/status";

/**
 * Whether each harness can run here. Only installed harnesses read their catalog, which starts
 * the CLI, to learn whether the account is signed in.
 */
export function useHarnessReadiness(agentId?: string, local = true) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = local && !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const recheck = useHarnessRecheck(userId, organizationId);
  const inspection = (harness: HarnessKind) =>
    status.data?.find((entry) => entry.harness === harness);
  const catalogs = useQueries({
    queries: harnessOptions.map((option) => ({
      ...harnessModelsQueryOptions(userId, organizationId, option.value, agentId),
      enabled: desktop && !!inspection(option.value)?.available,
    })),
  });
  // SAFETY: the entries come from harnessOptions, which lists every harness once.
  const readiness = Object.fromEntries(
    harnessOptions.map((option, index) => {
      const catalog = catalogs[index];
      return [
        option.value,
        harnessReadiness({
          desktop,
          inspection: inspection(option.value),
          catalog: catalog.data,
          error: status.isError || catalog.isError,
        }),
      ];
    }),
  ) as Record<HarnessKind, HarnessReadiness>;
  return {
    readiness,
    checking:
      status.isFetching ||
      recheck.isPending ||
      harnessOptions.some((option) => readiness[option.value] === "checking"),
    recheck: () => recheck.mutate(),
  };
}
