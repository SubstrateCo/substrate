import type { HarnessKind, HarnessSignInState } from "@substrate/contracts/harness-runtime";

import {
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { appendHarnessOutput, harnessPollMs } from "./output";
import { withDeviceHarness, readDeviceSignIn } from "@/api/device/harness";

export function harnessSignInQueryOptions(
  userId: string,
  organizationId: string,
  loginId: string | undefined,
  previous: () => HarnessSignInState | undefined,
  deviceId?: string,
) {
  return queryOptions({
    queryKey: queryKeys.harnessSignIn(userId, organizationId, loginId ?? "", deviceId),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === "running" ? harnessPollMs : false),
    queryFn: loginId
      ? async () => {
          const last = previous();
          const next = await readDeviceSignIn(
            organizationId,
            { loginId, cursor: last?.cursor ?? 0 },
            deviceId,
          );
          return { ...next, output: appendHarnessOutput(last?.output, next.output) };
        }
      : skipToken,
  });
}

export function invalidateHarnessModels(client: QueryClient, userId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.allHarnessModels(userId) }]);
}

export function invalidateSignIn(
  client: QueryClient,
  userId: string,
  organizationId: string,
  loginId: string,
  deviceId?: string,
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.harnessSignIn(userId, organizationId, loginId, deviceId) },
  ]);
}

export function useHarnessSignInMutations(
  userId: string,
  organizationId: string,
  deviceId?: string,
) {
  const client = useQueryClient();
  const refreshCatalogs = () => invalidateHarnessModels(client, userId);
  const start = useMutation({
    mutationFn: (input: { harness: HarnessKind; methodId: string }) =>
      withDeviceHarness(organizationId, (bridge) => bridge.signIn(input), deviceId),
    onSuccess: (state) =>
      client.setQueryData(
        queryKeys.harnessSignIn(userId, organizationId, state.loginId, deviceId),
        state,
      ),
  });
  const send = useMutation({
    mutationFn: (input: { loginId: string; text: string }) =>
      withDeviceHarness(organizationId, (bridge) => bridge.sendSignInInput(input), deviceId),
    onSuccess: (_, input) =>
      invalidateSignIn(client, userId, organizationId, input.loginId, deviceId),
  });
  const cancel = useMutation({
    mutationFn: (loginId: string) =>
      withDeviceHarness(organizationId, (bridge) => bridge.cancelSignIn({ loginId }), deviceId),
    onSuccess: (_, loginId) => invalidateSignIn(client, userId, organizationId, loginId, deviceId),
  });
  const signOut = useMutation({
    mutationFn: (harness: HarnessKind) =>
      withDeviceHarness(organizationId, (bridge) => bridge.signOut({ harness }), deviceId),
    onSuccess: refreshCatalogs,
  });
  return { start, send, cancel, signOut, refreshCatalogs };
}
