import type { HarnessKind, HarnessSignInState } from "@substrate/contracts/harness-runtime";

import {
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { useInvalidatingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { appendHarnessOutput, harnessPollMs } from "./output";
import { readDeviceSignIn } from "@/api/device/harness";
import { requireDevice } from "@/api/device/runtime";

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
  const device = () => requireDevice(organizationId, deviceId).connection.client;
  const refreshCatalogs = () => invalidateHarnessModels(client, userId);
  const start = useMutation({
    mutationFn: (input: { harness: HarnessKind; methodId: string }) =>
      device().harnessSignIn({ organizationId, ...input }),
    onSuccess: (state) =>
      client.setQueryData(
        queryKeys.harnessSignIn(userId, organizationId, state.loginId, deviceId),
        state,
      ),
  });
  const send = useInvalidatingMutation(
    async (input: { loginId: string; text: string }) => {
      await device().harnessSignInInput({ organizationId, ...input });
    },
    (client, _, input) => invalidateSignIn(client, userId, organizationId, input.loginId, deviceId),
  );
  const cancel = useInvalidatingMutation(
    async (loginId: string) => {
      await device().harnessSignInCancel({ organizationId, loginId });
    },
    (client, _, loginId) => invalidateSignIn(client, userId, organizationId, loginId, deviceId),
  );
  const signOut = useInvalidatingMutation(async (harness: HarnessKind) => {
    await device().harnessSignOut({ organizationId, harness });
  }, refreshCatalogs);
  return { start, send, cancel, signOut, refreshCatalogs };
}
