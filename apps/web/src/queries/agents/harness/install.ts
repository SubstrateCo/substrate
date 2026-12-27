import type {
  HarnessInstallAction,
  HarnessInstallState,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { queryOptions, skipToken, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { appendHarnessOutput, harnessPollMs } from "./output";
import { withDeviceHarness, readDeviceInstall } from "@/api/device/harness";

export function harnessInstallQueryOptions(
  userId: string,
  organizationId: string,
  jobId: string | undefined,
  previous: () => HarnessInstallState | undefined,
  deviceId?: string,
) {
  return queryOptions({
    queryKey: queryKeys.harnessInstall(userId, organizationId, jobId ?? "", deviceId),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === "running" ? harnessPollMs : false),
    queryFn: jobId
      ? async () => {
          const read = (cursor: number) =>
            readDeviceInstall(organizationId, { jobId, cursor }, deviceId);
          const last = previous();
          let next = await read(last?.cursor ?? 0);
          let output = appendHarnessOutput(last?.output, next.output);
          while (next.status !== "running" && next.hasMore) {
            next = await read(next.cursor);
            output = appendHarnessOutput(output, next.output);
          }
          return { ...next, output };
        }
      : skipToken,
  });
}

export function useHarnessInstallMutations(
  userId: string,
  organizationId: string,
  deviceId?: string,
) {
  const client = useQueryClient();
  const refreshHarnesses = () =>
    Promise.all([
      invalidateTargets(client, [{ queryKey: queryKeys.allHarnessStatus(userId) }]),
      client.resetQueries({ queryKey: queryKeys.allHarnessModels(userId) }),
    ]);
  const start = useMutation({
    mutationFn: (input: { harness: HarnessKind; action: HarnessInstallAction }) =>
      withDeviceHarness(organizationId, (bridge) => bridge.installHarness(input), deviceId),
    onSuccess: (state) =>
      client.setQueryData(
        queryKeys.harnessInstall(userId, organizationId, state.jobId, deviceId),
        state,
      ),
  });
  const cancel = useMutation({
    mutationFn: (jobId: string) =>
      withDeviceHarness(organizationId, (bridge) => bridge.cancelInstall({ jobId }), deviceId),
    onSuccess: (_result, jobId) =>
      client.invalidateQueries({
        queryKey: queryKeys.harnessInstall(userId, organizationId, jobId, deviceId),
      }),
  });
  return { start, cancel, refreshHarnesses };
}
