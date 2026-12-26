import { readResult } from "@substrate/contracts/http-result";

import { queryOptions } from "@tanstack/react-query";

import { desktopApi } from "@/api/client";
import { queryKeys } from "@/queries/keys";

export const desktopReleaseQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.desktopRelease,
    queryFn: ({ signal }) => readResult(desktopApi.release.$get({}, { init: { signal } })),
    staleTime: 60_000,
    meta: { refreshError: "Couldn’t refresh the installers" },
  });
