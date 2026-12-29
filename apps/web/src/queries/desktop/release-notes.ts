import type { DesktopUpdatesAPI } from "@substrate/contracts/desktop/updates-ipc";

import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";

export const desktopReleaseNotesQueryOptions = (
  bridge: DesktopUpdatesAPI,
  current: string,
  previous: string | null,
) =>
  queryOptions({
    queryKey: queryKeys.desktopReleaseNotes(current, previous),
    queryFn: () => bridge.getReleaseNotes({ previous }),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
