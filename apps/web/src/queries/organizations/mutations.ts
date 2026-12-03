import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export function organizationMutationOptions(queryClient: QueryClient, organizationId: string) {
  const changed = [
    { queryKey: queryKeys.organizations },
    { queryKey: queryKeys.organizationDetail(organizationId) },
  ];
  const onSuccess = () => invalidateTargets(queryClient, changed);
  const rename = {
    mutationFn: async (name: string) =>
      unwrap(await authClient.organization.update({ organizationId, data: { name } })),
    onSuccess,
  };
  const changeRole = {
    mutationFn: async ({ memberId, role }: { memberId: string; role: OrganizationRole }) =>
      unwrap(await authClient.organization.updateMemberRole({ organizationId, memberId, role })),
    onSuccess,
  };
  const removeMember = {
    mutationFn: async (memberId: string) =>
      unwrap(
        await authClient.organization.removeMember({ organizationId, memberIdOrEmail: memberId }),
      ),
    onSuccess: () =>
      invalidateTargets(queryClient, [
        ...changed,
        { queryKey: queryKeys.messaging(organizationId) },
      ]),
  };
  return { rename, changeRole, removeMember };
}

export function useOrganizationMutations(organizationId: string) {
  const options = organizationMutationOptions(useQueryClient(), organizationId);
  return {
    rename: useMutation(options.rename),
    changeRole: useMutation(options.changeRole),
    removeMember: useMutation(options.removeMember),
  };
}
