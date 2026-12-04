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
import { harnessBridge, withHarnessSession } from "@/lib/desktop/bridges";

const outputLimit = 200_000;
const pollMs = 500;

function appendSignInOutput(
  previous: HarnessSignInState | undefined,
  next: HarnessSignInState,
): HarnessSignInState {
  const output = (previous?.output ?? "") + next.output;
  return { ...next, output: output.length > outputLimit ? output.slice(-outputLimit) : output };
}

export function harnessSignInQueryOptions(
  userId: string,
  organizationId: string,
  loginId: string | undefined,
  previous: () => HarnessSignInState | undefined,
) {
  return queryOptions({
    queryKey: queryKeys.harnessSignIn(userId, organizationId, loginId ?? ""),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === "running" ? pollMs : false),
    queryFn: loginId
      ? async () => {
          const bridge = harnessBridge();
          if (!bridge) throw new Error("Open Substrate on your desktop to sign in.");
          const last = previous();
          const next = await bridge.readSignIn({ loginId, cursor: last?.cursor ?? 0 });
          return appendSignInOutput(last, next);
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
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.harnessSignIn(userId, organizationId, loginId) },
  ]);
}

export function useHarnessSignInMutations(userId: string, organizationId: string) {
  const client = useQueryClient();
  const refreshCatalogs = () => invalidateHarnessModels(client, userId);
  const start = useMutation({
    mutationFn: (input: { harness: HarnessKind; methodId: string }) =>
      withHarnessSession(organizationId, (bridge) => bridge.signIn(input)),
    onSuccess: (state) =>
      client.setQueryData(queryKeys.harnessSignIn(userId, organizationId, state.loginId), state),
  });
  const send = useMutation({
    mutationFn: (input: { loginId: string; text: string }) =>
      withHarnessSession(organizationId, (bridge) => bridge.sendSignInInput(input)),
    onSuccess: (_, input) => invalidateSignIn(client, userId, organizationId, input.loginId),
  });
  const cancel = useMutation({
    mutationFn: (loginId: string) =>
      withHarnessSession(organizationId, (bridge) => bridge.cancelSignIn({ loginId })),
    onSuccess: (_, loginId) => invalidateSignIn(client, userId, organizationId, loginId),
  });
  const signOut = useMutation({
    mutationFn: (harness: HarnessKind) =>
      withHarnessSession(organizationId, (bridge) => bridge.signOut({ harness })),
    onSuccess: refreshCatalogs,
  });
  return { start, send, cancel, signOut, refreshCatalogs };
}
