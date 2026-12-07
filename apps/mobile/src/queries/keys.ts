export interface QueryScope {
  userId: string;
  organizationId: string;
}
type QueryFilters = Readonly<
  Record<string, string | number | boolean | null | undefined | readonly string[]>
>;

export const queryKeys = {
  account: (userId: string) => ["account", userId] as const,
  workspace: ({ userId, organizationId }: QueryScope) =>
    ["account", userId, "workspace", organizationId] as const,
  domain: (scope: QueryScope, domain: string) => [...queryKeys.workspace(scope), domain] as const,
  list: (scope: QueryScope, domain: string, filters: QueryFilters = {}) =>
    [...queryKeys.domain(scope, domain), "list", filters] as const,
  detail: (scope: QueryScope, domain: string, id: string) =>
    [...queryKeys.domain(scope, domain), "detail", id] as const,
  /** What needs the account in every workspace. Focus lists sit under it, so hints refresh both. */
  attention: (userId: string) => [...queryKeys.account(userId), "attention"] as const,
  attentionFocus: (scope: QueryScope) =>
    [...queryKeys.attention(scope.userId), "focus", scope.organizationId] as const,
  notificationPreferences: (userId: string) =>
    [...queryKeys.account(userId), "notification-preferences"] as const,
  apps: (scope: QueryScope) => queryKeys.domain(scope, "apps"),
  agentWork: (scope: QueryScope) => queryKeys.domain(scope, "agent-work"),
  needsYou: (scope: QueryScope) => [...queryKeys.agentWork(scope), "needs-you"] as const,
  notifications: (scope: QueryScope) => queryKeys.domain(scope, "notifications"),
  recordLabels: (scope: QueryScope, ids: readonly string[]) =>
    [...queryKeys.domain(scope, "record-labels"), ids] as const,
};
