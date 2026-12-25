import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import type { QueryClient } from "@tanstack/react-query";

import { useSettlingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { authClient } from "@/api/auth/client";
import { unwrapVoid } from "@/api/auth/result";

export function invalidateInvitations(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.invitations(organizationId) }]);
}

export function useInvitationMutations(organizationId: string) {
  const invalidate = (client: QueryClient) => invalidateInvitations(client, organizationId);
  return {
    invite: useSettlingMutation(
      ({
        email,
        role,
        resend = false,
      }: {
        email: string;
        role: OrganizationRole;
        resend?: boolean;
      }) =>
        unwrapVoid(
          authClient.organization.inviteMember({
            organizationId,
            email,
            role,
            resend,
          }),
        ),
      invalidate,
    ),
    cancel: useSettlingMutation(
      (invitationId: string) =>
        unwrapVoid(authClient.organization.cancelInvitation({ invitationId })),
      invalidate,
      { errorMessage: "We couldn’t cancel this invitation. Please try again." },
    ),
  };
}
