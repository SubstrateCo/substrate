import type { FlagSnapshot } from "@substrate/contracts/feature-flags";

import { skipToken, useQuery } from "@tanstack/react-query";

import { createContext } from "react";

import { getFeatureFlags } from "@/api/organizations/feature-flags";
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
      ? ({ signal }) => getFeatureFlags({ data: { organizationId }, signal })
      : skipToken,
    refetchInterval: live ? false : 300_000,
    refetchOnReconnect: "always",
  });
  return !result.error && result.data?.organizationId === organizationId
    ? result.data?.flags
    : undefined;
}
