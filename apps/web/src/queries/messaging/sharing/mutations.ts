import type { SharingConfirmation } from "@substrate/contracts/messaging/sharing";

import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { useContext } from "react";

import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import {
  acceptSharingInvitation,
  declineSharingInvitation,
  disconnectSharing,
  removeSharing,
  shareOrganization,
} from "@/api/messaging/sharing";
import { MeetingOrganizationContext } from "@/lib/meetings/meeting-organization-context";
import { organizationActivationOptions } from "@/queries/organizations/selection-mutations";

type SharingAction =
  | { kind: "share"; partnerOrganizationId: string }
  | Pick<SharingConfirmation, "kind" | "id">;

export function useSharingAction(organizationId: string, conversationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: SharingAction) => {
      const base = { organizationId, conversationId };
      switch (input.kind) {
        case "share":
          return shareOrganization({
            data: { ...base, partnerOrganizationId: input.partnerOrganizationId },
          });
        case "disconnect":
          return disconnectSharing({ data: { ...base, partnerOrganizationId: input.id } });
        case "remove":
          return removeSharing({ data: { ...base, actorId: input.id } });
      }
    },
    onSuccess: () => invalidateSharing(client, organizationId),
  });
}

export function invalidateSharing(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.organization(organizationId) },
    { queryKey: queryKeys.sharingInvitations },
  ]);
}

function sharingDecisionOptions<TResult>(invitationId: string, mutationFn: () => Promise<TResult>) {
  return mutationOptions({
    mutationFn,
    scope: { id: `sharing-invitation:${invitationId}` },
    gcTime: 0,
  });
}

export function useAcceptSharingInvitation(invitationId: string, organizationId: string) {
  return useMutation(
    sharingDecisionOptions(invitationId, () =>
      acceptSharingInvitation({ data: { invitationId, organizationId } }),
    ),
  );
}

export function useDeclineSharingInvitation(invitationId: string) {
  return useMutation(
    sharingDecisionOptions(invitationId, () =>
      declineSharingInvitation({ data: { invitationId } }),
    ),
  );
}

export function useActivateSharingOrganization() {
  const meetingOrganizationId = useContext(MeetingOrganizationContext);
  return useMutation(organizationActivationOptions(undefined, meetingOrganizationId).openLinked);
}
