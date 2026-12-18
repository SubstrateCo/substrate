import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessOptions } from "@/lib/agents/harness/harness-meta";
import {
  defaultHarness,
  harnessReadiness,
  type HarnessReadiness,
} from "@/lib/agents/harness/harness-readiness";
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

/** Tracks harness readiness, the chosen runtime/model pair, and its local model catalog. */
export function useRuntimeSelection({
  local = true,
  lockedHarness,
}: {
  local?: boolean;
  lockedHarness?: HarnessKind;
} = {}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = local && !!harnessBridge();
  const { readiness } = useHarnessReadiness(undefined, local);
  const [picked, setPicked] = useState<HarnessKind>();
  const [model, setModel] = useState<string>();
  const harness = lockedHarness ?? picked ?? defaultHarness(readiness);
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness ?? "opencode"),
    enabled: desktop && !!harness,
  });
  const models = (desktop && catalog.data?.models) || [];
  const selectHarness = (next: HarnessKind) => {
    // A model belongs to its harness.
    if (next !== harness) setModel(undefined);
    setPicked(next);
  };
  return { readiness, harness, model, models, setModel, selectHarness };
}
