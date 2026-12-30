import { ApiError } from "@substrate/contracts/http-result";
import type { OperatorUserStatus } from "@substrate/contracts/operator";

import { queryOptions, skipToken } from "@tanstack/react-query";

import { flagDetail, listFlags, organizationFlags } from "@/api/feature-flags";
import {
  listUsers,
  lookupOrganizations,
  readBanImpact,
  readDeletionImpact,
  readOperator,
  readOrganization,
} from "@/api/operator";

export const operatorKeys = {
  all: ["operator"] as const,
  identity: (userId: string) => ["operator", userId, "identity"] as const,
  lookups: (userId: string) => ["operator", userId, "lookup"] as const,
  lookup: (userId: string, query: string, offset: number) =>
    [...operatorKeys.lookups(userId), query, offset] as const,
  users: (userId: string, query: string, offset: number, status: OperatorUserStatus) =>
    ["operator", userId, "users", query, offset, status] as const,
  banImpact: (operatorId: string, userId: string) =>
    ["operator", operatorId, "ban-impact", userId] as const,
  deletionImpact: (operatorId: string, organizationId: string) =>
    ["operator", operatorId, "deletion-impact", organizationId] as const,
  organization: (userId: string, organizationId: string) =>
    ["operator", userId, "organizations", organizationId] as const,
  featureFlags: (userId: string) => ["operator", userId, "feature-flags"] as const,
  featureFlagDetail: (userId: string, key: string) =>
    ["operator", userId, "feature-flags", "detail", key] as const,
  organizationFlags: (userId: string, organizationId?: string) =>
    ["operator", userId, "feature-flags", "organization", organizationId] as const,
};

export const operatorQuery = (userId: string) =>
  queryOptions({
    queryKey: operatorKeys.identity(userId),
    queryFn: async ({ signal }) => {
      const operator = await readOperator(signal);
      if (operator.user.id !== userId)
        throw new ApiError("FORBIDDEN", "The signed-in account changed.", 403);
      return operator;
    },
  });

export const organizationLookupQuery = (userId: string, query: string, offset = 0) =>
  queryOptions({
    queryKey: operatorKeys.lookup(userId, query, offset),
    queryFn: ({ signal }) => lookupOrganizations(query, offset, signal),
  });

export const usersQuery = (
  userId: string,
  query: string,
  offset: number,
  status: OperatorUserStatus = "all",
) =>
  queryOptions({
    queryKey: operatorKeys.users(userId, query, offset, status),
    queryFn: ({ signal }) => listUsers(query, offset, status, signal),
  });

export const banImpactQuery = (operatorId: string, userId: string) =>
  queryOptions({
    queryKey: operatorKeys.banImpact(operatorId, userId),
    queryFn: ({ signal }) => readBanImpact(userId, signal),
    staleTime: 0,
  });

export const deletionImpactQuery = (operatorId: string, organizationId: string) =>
  queryOptions({
    queryKey: operatorKeys.deletionImpact(operatorId, organizationId),
    queryFn: ({ signal }) => readDeletionImpact(organizationId, signal),
    staleTime: 0,
  });

export const organizationQuery = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: operatorKeys.organization(userId, organizationId),
    queryFn: ({ signal }) => readOrganization(organizationId, signal),
  });

export const flagsQuery = (userId: string) =>
  queryOptions({
    queryKey: operatorKeys.featureFlags(userId),
    queryFn: ({ signal }) => listFlags(signal),
  });

export const flagDetailQuery = (userId: string, key: string) =>
  queryOptions({
    queryKey: operatorKeys.featureFlagDetail(userId, key),
    queryFn: ({ signal }) => flagDetail(key, signal),
  });

export const organizationFlagsQuery = (userId: string, id?: string) =>
  queryOptions({
    queryKey: operatorKeys.organizationFlags(userId, id),
    queryFn: id ? ({ signal }) => organizationFlags(id, signal) : skipToken,
  });
