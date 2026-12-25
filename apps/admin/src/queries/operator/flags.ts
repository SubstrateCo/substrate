import { useQuery, skipToken } from "@tanstack/react-query";

import { operatorKeys } from "./queries";
import { flagDetail, listFlags, organizationFlags } from "@/api/feature-flags";

export function useFlags(userId: string) {
  return useQuery({
    queryKey: operatorKeys.featureFlags(userId),
    queryFn: ({ signal }) => listFlags(signal),
  });
}
export function useFlagDetail(userId: string, key: string) {
  return useQuery({
    queryKey: operatorKeys.featureFlagDetail(userId, key),
    queryFn: ({ signal }) => flagDetail(key, signal),
  });
}
export function useOrganizationFlags(userId: string, id?: string) {
  return useQuery({
    queryKey: operatorKeys.organizationFlags(userId, id),
    queryFn: id ? ({ signal }) => organizationFlags(id, signal) : skipToken,
  });
}
