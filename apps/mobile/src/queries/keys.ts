import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

export type QueryScope = Parameters<typeof queryKeys.workspace>[0];
type QueryFilters = Readonly<
  Record<string, string | number | boolean | null | undefined | readonly string[]>
>;

export const queryKeys = {
  account: (userId: string) => ["account", userId] as const,
  workspace: ({ userId, organizationId }: WorkspaceIdentity) =>
    ["account", userId, "workspace", organizationId] as const,
  domain: (scope: WorkspaceIdentity, domain: string) =>
    [...queryKeys.workspace(scope), domain] as const,
  list: (scope: WorkspaceIdentity, domain: string, filters: QueryFilters = {}) =>
    [...queryKeys.domain(scope, domain), "list", filters] as const,
  detail: (scope: WorkspaceIdentity, domain: string, id: string) =>
    [...queryKeys.domain(scope, domain), "detail", id] as const,
};
