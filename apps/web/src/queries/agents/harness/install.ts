import type {
  HarnessInstallAction,
  HarnessInstallState,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { queryOptions, skipToken, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { appendHarnessOutput, harnessPollMs } from "./output";
import { harnessBridge, withHarnessSession } from "@/lib/desktop/bridges";

export function harnessInstallQueryOptions(
  userId: string,
  organizationId: string,
  jobId: string | undefined,
  previous: () => HarnessInstallState | undefined,
) {
  return queryOptions({
    queryKey: queryKeys.harnessInstall(userId, organizationId, jobId ?? ""),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === "running" ? harnessPollMs : false),
    queryFn: jobId
      ? async () => {
          const bridge = harnessBridge();
          if (!bridge) throw new Error("Open Substrate on your desktop to update harnesses.");
          const last = previous();
          let next = await bridge.readInstall({ jobId, cursor: last?.cursor ?? 0 });
          let output = appendHarnessOutput(last?.output, next.output);
          while (next.status !== "running" && next.hasMore) {
            next = await bridge.readInstall({ jobId, cursor: next.cursor });
            output = appendHarnessOutput(output, next.output);
          }
          return { ...next, output };
        }
      : skipToken,
  });
}

export function useHarnessInstallMutations(userId: string, organizationId: string) {
  const client = useQueryClient();
  const refreshHarnesses = () =>
    Promise.all([
      invalidateTargets(client, [{ queryKey: queryKeys.allHarnessStatus(userId) }]),
      client.resetQueries({ queryKey: queryKeys.allHarnessModels(userId) }),
    ]);
  const start = useMutation({
    mutationFn: (input: { harness: HarnessKind; action: HarnessInstallAction }) =>
      withHarnessSession(organizationId, (bridge) => bridge.installHarness(input)),
    onSuccess: (state) =>
      client.setQueryData(queryKeys.harnessInstall(userId, organizationId, state.jobId), state),
  });
  const cancel = useMutation({
    mutationFn: (jobId: string) =>
      withHarnessSession(organizationId, (bridge) => bridge.cancelInstall({ jobId })),
    onSuccess: (_result, jobId) =>
      client.invalidateQueries({
        queryKey: queryKeys.harnessInstall(userId, organizationId, jobId),
      }),
  });
  return { start, cancel, refreshHarnesses };
}
