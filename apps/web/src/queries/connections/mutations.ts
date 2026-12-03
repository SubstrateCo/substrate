import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { disconnectConnection, inviteConnection, revokeConnection } from "@/api/connections";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

type ConnectionAction =
  | { kind: "invite"; email: string }
  | { kind: "disconnect" | "revoke"; id: string };

export function useConnectionAction(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (action: ConnectionAction) => {
      switch (action.kind) {
        case "invite":
          return inviteConnection({ data: { organizationId, email: action.email } });
        case "disconnect":
          return disconnectConnection({ data: { organizationId, connectionId: action.id } });
        case "revoke":
          return revokeConnection({ data: { organizationId, invitationId: action.id } });
      }
    },
    onSuccess: () => invalidateConnections(client, organizationId),
  });
}

export function invalidateConnections(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.organization(organizationId) },
    { queryKey: queryKeys.sharingInvitations },
  ]);
}
