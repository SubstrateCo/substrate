import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";

export function useHarnessStatus(userId: string, organizationId: string, local = true) {
  const desktop = local && !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const inspection = (harness: HarnessKind | undefined) =>
    status.data?.find((entry) => entry.harness === harness);
  return { desktop, status, inspection };
}
