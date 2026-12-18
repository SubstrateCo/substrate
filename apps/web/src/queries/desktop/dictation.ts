import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect } from "react";

import { queryKeys } from "../keys";

const dictationOptions = (bridge: DictationAPI) =>
  queryOptions({
    queryKey: queryKeys.desktopDictation,
    queryFn: () => bridge.get(),
    staleTime: 30_000,
    retry: false,
  });

export function useDictationStatus(bridge: DictationAPI) {
  const client = useQueryClient();
  useEffect(
    () =>
      bridge.onChange((status) => {
        client.setQueryData(queryKeys.desktopDictation, status);
      }),
    [bridge, client],
  );
  return useQuery(dictationOptions(bridge));
}

export function useDictationPreference(bridge: DictationAPI) {
  const client = useQueryClient();
  return useMutation({
    meta: { errorMessage: "Couldn’t save your dictation preference." },
    mutationFn: (enabled: boolean) => bridge.setEnabled(enabled),
    onSuccess: (status) => client.setQueryData(queryKeys.desktopDictation, status),
  });
}
