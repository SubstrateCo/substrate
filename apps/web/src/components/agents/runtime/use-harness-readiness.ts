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
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { harnessStatusQueryOptions, useHarnessRecheck } from "@/queries/agents/harness/status";
import { useHarnessTarget } from "@/queries/device/harness";

/** Whether each harness can run here. Only installed harnesses probe their catalog for sign-in. */
export function useHarnessReadiness(agentId?: string, local = true, deviceId?: string) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useHarnessTarget(organizationId, agentId, local, deviceId);
  const desktop = target.available;
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId, target.deviceId),
    enabled: desktop,
  });
  const recheck = useHarnessRecheck(userId, organizationId, target.deviceId);
  const inspection = (harness: HarnessKind) =>
    status.data?.find((entry) => entry.harness === harness);
  const catalogs = useQueries({
    queries: harnessOptions.map((option) => ({
      ...harnessModelsQueryOptions(userId, organizationId, option.value, agentId, target.deviceId),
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
  deviceId,
}: {
  local?: boolean;
  lockedHarness?: HarnessKind;
  deviceId?: string;
} = {}) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useHarnessTarget(organizationId, undefined, local, deviceId);
  const desktop = target.available;
  const { readiness } = useHarnessReadiness(undefined, local, target.deviceId);
  const [picked, setPicked] = useState<HarnessKind>();
  const [model, setModel] = useState<string>();
  const harness = lockedHarness ?? picked ?? defaultHarness(readiness);
  const catalog = useQuery({
    ...harnessModelsQueryOptions(
      userId,
      organizationId,
      harness ?? "opencode",
      undefined,
      target.deviceId,
    ),
    enabled: desktop && !!harness,
  });
  const selectHarness = (next: HarnessKind) => {
    if (next !== harness) setModel(undefined);
    setPicked(next);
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
