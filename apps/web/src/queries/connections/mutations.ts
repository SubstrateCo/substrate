import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { disconnectConnection, inviteConnection, revokeConnection } from "@/api/connections";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export type ConnectionRemovalAction = { kind: "disconnect" | "revoke"; id: string };

type ConnectionAction = { kind: "invite"; email: string } | ConnectionRemovalAction;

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
    onSuccess: (_result, action) =>
      invalidateConnections(client, organizationId, action.kind === "disconnect"),
  });
}

/**
 * An invitation changes only the connection list and the invitations. A disconnect also ends
 * what the partner shared, so it rechecks the workspace's data.
 */
export function invalidateConnections(
  client: QueryClient,
  organizationId: string,
  disconnected = true,
) {
  return invalidateTargets(client, [
    {
      queryKey: disconnected
        ? queryKeys.organization(organizationId)
        : queryKeys.connections(organizationId),
    },
    { queryKey: queryKeys.sharingInvitations },
  ]);
}
