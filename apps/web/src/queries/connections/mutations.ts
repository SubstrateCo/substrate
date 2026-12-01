import { useMutation, useQueryClient } from "@tanstack/react-query";

import { disconnectConnection, inviteConnection, revokeConnection } from "@/api/connections";
import { queryKeys } from "@/queries/keys";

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
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.organization(organizationId) }),
        client.invalidateQueries({ queryKey: queryKeys.sharingInvitations }),
      ]),
  });
}
