import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { authClient } from "@/api/auth-client";
import { useAuth } from "@/auth/provider";
import { authChecked, authResult } from "@/features/auth/result";
import { queryKeys } from "@/queries/keys";

/** The account's keys: they outlive a workspace switch, which clears workspace data. */
export const accountKeys = {
  organizations: (userId: string) => [...queryKeys.account(userId), "organizations"] as const,
  invitations: (userId: string) => [...queryKeys.account(userId), "user-invitations"] as const,
  invitation: (userId: string, id: string) =>
    [...queryKeys.account(userId), "invitation", id] as const,
};

/** The verified account. It reads the session store, so sheets rendered outside the auth provider can use it. */
function useAccountId() {
  const user = authClient.useSession().data?.user;
  return user?.emailVerified ? user.id : undefined;
}

/** The workspaces the person belongs to, with their logos. */
export function useOrganizations(enabled = true) {
  const userId = useAccountId();
  return useQuery({
    queryKey: accountKeys.organizations(userId ?? ""),
    enabled: enabled && !!userId,
    queryFn: async () => authResult(await authClient.organization.list()),
  });
}

/** Invitations sent to the person's email. */
export function useUserInvitations() {
  const userId = useAccountId();
  return useQuery({
    queryKey: accountKeys.invitations(userId ?? ""),
    enabled: !!userId,
    queryFn: async () => authResult(await authClient.organization.listUserInvitations()),
  });
}

export function useInvitation(invitationId: string | undefined) {
  const userId = useAccountId();
  return useQuery({
    queryKey: accountKeys.invitation(userId ?? "", invitationId ?? ""),
    retry: false,
    queryFn:
      userId && invitationId
        ? async () =>
            authResult(await authClient.organization.getInvitation({ query: { id: invitationId } }))
        : skipToken,
  });
}

/** Opens a workspace. The auth provider clears the previous workspace's data first. */
export function useActivateWorkspace() {
  const { setActiveOrganization } = useAuth();
  return useMutation({
    mutationFn: async (organizationId: string) => {
      await setActiveOrganization(organizationId);
      return organizationId;
    },
  });
}

export function useCreateWorkspace() {
  const client = useQueryClient();
  const userId = useAccountId();
  return useMutation({
    mutationFn: async (input: { name: string; slug: string }) =>
      authResult(await authClient.organization.create(input)),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: accountKeys.organizations(userId ?? "") }),
  });
}

export function useAcceptInvitation() {
  const client = useQueryClient();
  const userId = useAccountId();
  return useMutation({
    mutationFn: async (invitationId: string) =>
      authResult(await authClient.organization.acceptInvitation({ invitationId })),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.account(userId ?? "") }),
  });
}

export function useDeclineInvitation() {
  const client = useQueryClient();
  const userId = useAccountId();
  return useMutation({
    mutationFn: async (invitationId: string) => {
      authChecked(await authClient.organization.rejectInvitation({ invitationId }));
    },
    onSuccess: (_result, invitationId) =>
      Promise.all([
        client.invalidateQueries({ queryKey: accountKeys.invitations(userId ?? "") }),
        client.invalidateQueries({
          queryKey: accountKeys.invitation(userId ?? "", invitationId),
          exact: true,
        }),
      ]),
  });
}
