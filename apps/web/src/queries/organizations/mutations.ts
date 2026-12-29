import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import {
  onlineManager,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";
import { leaveDocument } from "@/lib/navigation/unsaved-drafts";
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

/**
 * Deletes the workspace (owners only; the server purges everything in it) and leaves it the way a
 * workspace switch does: a new document at the workspace list, so nothing cached from the deleted
 * workspace stays in memory.
 */
export function useDeleteOrganization(organizationId: string) {
  return useMutation({
    // Never queue a permanent deletion for a later reconnect.
    networkMode: "always",
    mutationFn: async () => {
      if (!onlineManager.isOnline()) throw new Error("Reconnect to delete this workspace.");
      return leaveDocument("/organizations", async () => {
        unwrap(await authClient.organization.delete({ organizationId }));
      });
    },
  });
}

export function useOrganizationMutations(organizationId: string) {
  const options = organizationMutationOptions(useQueryClient(), organizationId);
  return {
    rename: useMutation(options.rename),
    changeRole: useMutation(options.changeRole),
    removeMember: useMutation(options.removeMember),
  };
}
