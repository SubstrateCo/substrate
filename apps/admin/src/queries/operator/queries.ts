import { queryOptions } from "@tanstack/react-query";

import { lookupOrganizations, readOperator, readOrganization } from "@/api/operator";

export const operatorKeys = {
  all: ["operator"] as const,
  identity: (userId: string) => ["operator", userId, "identity"] as const,
  lookup: (userId: string, query: string) => ["operator", userId, "lookup", query] as const,
  organization: (userId: string, organizationId: string) =>
    ["operator", userId, "organizations", organizationId] as const,
};

export const operatorQuery = (userId: string) =>
  queryOptions({
    queryKey: operatorKeys.identity(userId),
    queryFn: ({ signal }) => readOperator(signal),
  });

export const organizationLookupQuery = (userId: string, query: string) =>
  queryOptions({
    queryKey: operatorKeys.lookup(userId, query),
    queryFn: ({ signal }) => lookupOrganizations(query, signal),
    enabled: query.length > 0,
  });

export const organizationQuery = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: operatorKeys.organization(userId, organizationId),
    queryFn: ({ signal }) => readOrganization(organizationId, signal),
  });
