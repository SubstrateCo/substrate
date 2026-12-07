import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { accountKeys } from "./use-workspace-selection";
import { authClient } from "@/api/auth-client";
import { authResult } from "@/features/auth/result";
import { queryKeys, type QueryScope } from "@/queries/keys";

export const organizationDetailKey = (scope: QueryScope) =>
  [...queryKeys.workspace(scope), "organization"] as const;

/** The workspace with its members and invitations, as owners and admins manage it. */
export function useFullOrganization(scope: QueryScope) {
  return useQuery({
    queryKey: organizationDetailKey(scope),
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) =>
      authResult(
        await authClient.organization.getFullOrganization({
          query: { organizationId: scope.organizationId },
          fetchOptions: { signal },
        }),
      ),
  });
}

/** Rename, change a member's role, or remove a member; each refreshes the workspace's people. */
export function useOrganizationMutations(scope: QueryScope) {
  const client = useQueryClient();
  const { organizationId } = scope;
  const onSuccess = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: organizationDetailKey(scope) }),
      client.invalidateQueries({ queryKey: accountKeys.organizations(scope.userId) }),
    ]);
  return {
    rename: useMutation({
      mutationFn: async (name: string) =>
        authResult(await authClient.organization.update({ organizationId, data: { name } })),
      onSuccess,
    }),
    changeRole: useMutation({
      mutationFn: async ({ memberId, role }: { memberId: string; role: OrganizationRole }) =>
        authResult(
          await authClient.organization.updateMemberRole({ organizationId, memberId, role }),
        ),
      onSuccess,
    }),
    removeMember: useMutation({
      mutationFn: async (memberId: string) =>
        authResult(
          await authClient.organization.removeMember({
            organizationId,
            memberIdOrEmail: memberId,
          }),
        ),
      onSuccess,
    }),
  };
}
