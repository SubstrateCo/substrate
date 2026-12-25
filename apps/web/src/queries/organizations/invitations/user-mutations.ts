import type { QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation } from "../../invalidation";
import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { authClient } from "@/api/auth/client";
import { unwrapVoid } from "@/api/auth/result";

export function useDeclineInvitation() {
  return useInvalidatingMutation(
    (invitationId: string) =>
      unwrapVoid(authClient.organization.rejectInvitation({ invitationId })),
    (client, _result, invitationId) => invalidateDeclinedInvitation(client, invitationId),
  );
}

export function invalidateDeclinedInvitation(client: QueryClient, invitationId: string) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.userInvitations },
    { queryKey: queryKeys.invitation(invitationId), exact: true },
  ]);
}
