import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { invalidateTargets } from "../../targets";
import { authClient } from "@/api/auth/client";
import { authError } from "@/api/auth/error";

export function useDeclineInvitation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (invitationId: string) => {
      const result = await authClient.organization.rejectInvitation({ invitationId });
      if (result.error) throw authError(result.error);
    },
    onSuccess: (_result, invitationId) => invalidateDeclinedInvitation(client, invitationId),
  });
}

export function invalidateDeclinedInvitation(client: QueryClient, invitationId: string) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.userInvitations },
    { queryKey: queryKeys.invitation(invitationId), exact: true },
  ]);
}
