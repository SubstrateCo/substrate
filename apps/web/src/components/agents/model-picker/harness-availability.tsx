import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import type { StartInstall } from "../install/harness-installer";
import {
  HarnessAvailabilityView,
  type HarnessAvailabilityState,
} from "./harness-availability-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel, harnessSetupState } from "@/lib/agents/harness/harness-meta";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessStatusQueryOptions } from "@/queries/agents/harness-status";

export function HarnessAvailability({
  harness,
  onInstall,
}: {
  harness: HarnessKind;
  onInstall?: StartInstall;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const entry = status.data?.find((item) => item.harness === harness);
  let state: HarnessAvailabilityState;
  if (!desktop) state = { kind: "desktop-required" };
  else if (status.isPending) state = { kind: "checking" };
  else if (status.isError || !entry) state = { kind: "error" };
  else state = { kind: "ready", setup: harnessSetupState(entry) };
  return (
    <HarnessAvailabilityView
      label={harnessLabel(harness)}
      state={state}
      refreshing={status.isFetching}
      onRefresh={desktop ? () => void status.refetch() : undefined}
      onInstall={onInstall && ((action) => onInstall(harness, action))}
    />
  );
}
