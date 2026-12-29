import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { useHarnessStatus } from "./use-harness-status";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessOptions } from "@/lib/agents/harness/harness-meta";
import {
  defaultHarness,
  harnessReadiness,
  type HarnessReadiness,
} from "@/lib/agents/harness/harness-readiness";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";

/** Whether each harness can run here. Only installed harnesses probe their catalog for sign-in. */
export function useHarnessReadiness(agentId?: string, local = true) {
  const { userId, organizationId } = useWorkspaceScope();
  const { desktop, status, inspection } = useHarnessStatus(userId, organizationId, local);
  const catalogs = useQueries({
    queries: harnessOptions.map((option) => ({
      ...harnessModelsQueryOptions(userId, organizationId, option.value, agentId),
      enabled: desktop && !!inspection(option.value)?.available,
    })),
  });
  // SAFETY: harnessOptions lists every harness once.
  const readiness = Object.fromEntries(
    harnessOptions.map((option, index) => [
      option.value,
      harnessReadiness({
        desktop,
        inspection: inspection(option.value),
        catalog: catalogs[index]?.data,
        error: status.isError || Boolean(catalogs[index]?.isError),
      }),
    ]),
  ) as Record<HarnessKind, HarnessReadiness>;
  return { readiness, desktop };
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
  const { readiness, desktop } = useHarnessReadiness(undefined, local);
  const [picked, setPicked] = useState<{ harness: HarnessKind; model?: string }>();
  const harness = lockedHarness ?? picked?.harness ?? defaultHarness(readiness);
  const model = picked?.harness === harness ? picked?.model : undefined;
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness ?? "opencode"),
    enabled: desktop && !!harness,
  });
  const selectHarness = (next: HarnessKind) => {
    setPicked({ harness: next, model: next === harness ? model : undefined });
  };
  const setModel = (next: string | undefined) => {
    if (harness) setPicked({ harness, model: next });
  };
  return {
    readiness,
    harness,
    model,
    models: (desktop && catalog.data?.models) || [],
    setModel,
    selectHarness,
  };
}
