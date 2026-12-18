import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import type { QueryClient } from "@tanstack/react-query";

import { useSettlingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { authClient } from "@/api/auth/client";
import { authError } from "@/api/auth/error";

export function invalidateInvitations(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.invitations(organizationId) }]);
}

export function useInvitationMutations(organizationId: string) {
  const invalidate = (client: QueryClient) => invalidateInvitations(client, organizationId);
  return {
    invite: useSettlingMutation(
      async ({
        email,
        role,
        resend = false,
      }: {
        email: string;
        role: OrganizationRole;
        resend?: boolean;
      }) => {
        const result = await authClient.organization.inviteMember({
          organizationId,
          email,
          role,
          resend,
        });
        if (result.error) throw authError(result.error);
      },
      invalidate,
    ),
    cancel: useSettlingMutation(
      async (invitationId: string) => {
        const result = await authClient.organization.cancelInvitation({ invitationId });
        if (result.error) throw authError(result.error);
      },
      invalidate,
      { errorMessage: "We couldn’t cancel this invitation. Please try again." },
    ),
  };
}
