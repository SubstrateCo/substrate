import { useQuery, skipToken } from "@tanstack/react-query";

import { flagDetail, listFlags, organizationFlags } from "@/api/feature-flags";

export const flagQueries = (userId: string) => ["operator", userId, "feature-flags"] as const;
export function useFlags(userId: string) {
  return useQuery({ queryKey: flagQueries(userId), queryFn: ({ signal }) => listFlags(signal) });
}
export function useFlagDetail(userId: string, key: string) {
  return useQuery({
    queryKey: [...flagQueries(userId), "detail", key],
    queryFn: ({ signal }) => flagDetail(key, signal),
  });
}
export function useOrganizationFlags(userId: string, id?: string) {
  return useQuery({
    queryKey: [...flagQueries(userId), "organization", id],
    queryFn: id ? ({ signal }) => organizationFlags(id, signal) : skipToken,
  });
}
