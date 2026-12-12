import { useQuery } from "@tanstack/react-query";

import { useDeclineInvitationConfirm } from "./accept/use-decline-invitation";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isInvitationExpired } from "@/lib/organizations/invitations";
import { resourceState } from "@/lib/resource-state";
import { userInvitationsQueryOptions } from "@/queries/organizations/invitations/options";

export function useInvitationRows<T extends { expiresAt: Date | string }>(invitations: {
  data: T[] | undefined;
  error: Error | null;
}) {
  const now = useExpiryTime(invitations.data?.map((item) => item.expiresAt));
  return (resourceState(invitations).data ?? []).map((item) => ({
    ...item,
    expired: isInvitationExpired(item.expiresAt, now),
  }));
}

export function useUserInvitations() {
  const invitations = useQuery(userInvitationsQueryOptions());
  const pending = useInvitationRows(invitations);
  const decline = useDeclineInvitationConfirm();
  return { invitations, pending, decline };
}
