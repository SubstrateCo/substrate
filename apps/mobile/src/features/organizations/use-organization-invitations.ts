import type { OrganizationRole } from "@substrate/contracts/auth/permissions";
import { readResult } from "@substrate/contracts/http-result";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { authClient } from "@/api/auth-client";
import { api } from "@/api/client";
import { AuthFailure, authChecked, authResult } from "@/features/auth/result";
import { queryKeys, type QueryScope } from "@/queries/keys";

const invitationsKey = (scope: QueryScope) =>
  [...queryKeys.workspace(scope), "invitations"] as const;

/** Invitations this workspace sent. */
export function useOrganizationInvitations(scope: QueryScope) {
  return useQuery({
    queryKey: invitationsKey(scope),
    queryFn: async ({ signal }) =>
      authResult(
        await authClient.organization.listInvitations({
          query: { organizationId: scope.organizationId },
          fetchOptions: { signal },
        }),
      ),
  });
}

/** The invitation email could not be sent, but the invitation exists. */
export function isInvitationEmailFailure(error: Error) {
  return error instanceof AuthFailure && error.code === "INVITATION_EMAIL_FAILED";
}

export function useInvitationMutations(scope: QueryScope) {
  const client = useQueryClient();
  const { organizationId } = scope;
  const onSettled = () => client.invalidateQueries({ queryKey: invitationsKey(scope) });
  return {
    invite: useMutation({
      mutationFn: async (input: { email: string; role: OrganizationRole; resend?: boolean }) =>
        authChecked(
          await authClient.organization.inviteMember({
            organizationId,
            email: input.email,
            role: input.role,
            resend: input.resend ?? false,
          }),
        ),
      onSettled,
    }),
    cancel: useMutation({
      mutationFn: async (invitationId: string) =>
        authChecked(await authClient.organization.cancelInvitation({ invitationId })),
      onSettled,
    }),
    link: useMutation({
      mutationFn: async (invitationId: string) =>
        (
          await readResult(
            api.organizations.invitations[":invitationId"].link.$get({
              param: { invitationId },
              query: { organizationId },
            }),
          )
        ).url,
    }),
  };
}
