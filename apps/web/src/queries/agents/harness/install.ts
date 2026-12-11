import type {
  HarnessInstallAction,
  HarnessInstallState,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import { queryOptions, skipToken, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { harnessBridge, withHarnessSession } from "@/lib/desktop/bridges";

const outputLimit = 200_000;
const pollMs = 500;

function appendInstallOutput(
  previous: HarnessInstallState | undefined,
  next: HarnessInstallState,
): HarnessInstallState {
  const output = (previous?.output ?? "") + next.output;
  return { ...next, output: output.length > outputLimit ? output.slice(-outputLimit) : output };
}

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
    refetchInterval: (query) => (query.state.data?.status === "running" ? pollMs : false),
    queryFn: jobId
      ? async () => {
          const bridge = harnessBridge();
          if (!bridge) throw new Error("Open Substrate on your desktop to update harnesses.");
          const last = previous();
          let next = await bridge.readInstall({ jobId, cursor: last?.cursor ?? 0 });
          let result = appendInstallOutput(last, next);
          // A terminal job has a fixed, bounded log. Drain it before polling stops.
          while (next.status !== "running" && next.hasMore) {
            next = await bridge.readInstall({ jobId, cursor: next.cursor });
            result = appendInstallOutput(result, next);
          }
          return result;
        }
      : skipToken,
  });
}

export function useHarnessInstallMutations(userId: string, organizationId: string) {
  const client = useQueryClient();
  // A new or updated CLI changes what is detected and which models and sign-ins it offers. The
  // picker pins the catalogs it opens with, so stale ones are dropped instead of kept for a refetch.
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
