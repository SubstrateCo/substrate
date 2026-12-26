import { readResult } from "@substrate/contracts/http-result";
import type { SharingAction } from "@substrate/contracts/messaging/sharing";

import { mutationOptions, useMutation, type QueryClient } from "@tanstack/react-query";

import { useContext } from "react";

import { useInvalidatingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { api } from "@/api/client";
import { MeetingOrganizationContext } from "@/lib/meetings/meeting-organization-context";
import { organizationActivationOptions } from "@/queries/organizations/selection-mutations";

const sharing = api.messaging.sharing;

export function useSharingAction(organizationId: string, conversationId: string) {
  return useInvalidatingMutation(
    async (input: SharingAction) => {
      const base = { organizationId, conversationId };
      switch (input.kind) {
        case "share":
          return readResult(
            sharing.organization.$post({
              json: { ...base, partnerOrganizationId: input.partnerOrganizationId },
            }),
          );
        case "disconnect":
          return readResult(
            sharing.disconnect.$post({ json: { ...base, partnerOrganizationId: input.id } }),
          );
        case "remove":
          return readResult(sharing.remove.$post({ json: { ...base, actorId: input.id } }));
      }
    },
    (client) => invalidateSharing(client, organizationId),
  );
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
      readResult(sharing.accept.$post({ json: { invitationId, organizationId } })),
    ),
  );
}

export function useDeclineSharingInvitation(invitationId: string) {
  return useMutation(
    sharingDecisionOptions(invitationId, () =>
      readResult(sharing.decline.$post({ json: { invitationId } })),
    ),
  );
}

export function useActivateSharingOrganization() {
  const meetingOrganizationId = useContext(MeetingOrganizationContext);
  return useMutation(organizationActivationOptions(undefined, meetingOrganizationId).openLinked);
}
