import type { FlagSnapshot } from "@substrate/contracts/feature-flags";
import { readResult } from "@substrate/contracts/http-result";

import { skipToken, useQuery } from "@tanstack/react-query";

import { createContext } from "react";

import { api } from "@/api/client";
import { queryKeys } from "@/queries/keys";

export const FlagsContext = createContext<FlagSnapshot>({});

export function useWorkspaceFlags(
  organizationId: string | null | undefined,
  userId: string,
  live: boolean,
) {
  const result = useQuery({
    queryKey: queryKeys.featureFlags(organizationId ?? "", userId),
    queryFn: organizationId
      ? ({ signal }) =>
          readResult(
            api.organizations["feature-flags"].$get(
              { query: { organizationId } },
              { init: { signal } },
            ),
          )
      : skipToken,
    refetchInterval: live ? false : 300_000,
  });
  return !result.error && result.data?.organizationId === organizationId
    ? result.data?.flags
    : undefined;
}
