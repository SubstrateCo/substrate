import type { OperatorUserStatus } from "@substrate/contracts/operator";

import { queryOptions } from "@tanstack/react-query";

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
  lookup: (userId: string, query: string, offset: number) =>
    ["operator", userId, "lookup", query, offset] as const,
  organization: (userId: string, organizationId: string) =>
    ["operator", userId, "organizations", organizationId] as const,
};

export const operatorQuery = (userId: string) =>
  queryOptions({
    queryKey: operatorKeys.identity(userId),
    queryFn: ({ signal }) => readOperator(signal),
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
    queryKey: ["operator", userId, "users", query, offset, status],
    queryFn: ({ signal }) => listUsers(query, offset, status, signal),
  });

export const banImpactQuery = (operatorId: string, userId: string) =>
  queryOptions({
    queryKey: ["operator", operatorId, "ban-impact", userId],
    queryFn: ({ signal }) => readBanImpact(userId, signal),
    staleTime: 0,
  });

export const deletionImpactQuery = (operatorId: string, organizationId: string) =>
  queryOptions({
    queryKey: ["operator", operatorId, "deletion-impact", organizationId],
    queryFn: ({ signal }) => readDeletionImpact(organizationId, signal),
    staleTime: 0,
  });

export const organizationQuery = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: operatorKeys.organization(userId, organizationId),
    queryFn: ({ signal }) => readOrganization(organizationId, signal),
  });
