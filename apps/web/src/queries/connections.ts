import { readResult } from "@substrate/contracts/http-result";

import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { api, type Api, type ApiData } from "@/api/client";
import { useInvalidatingMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export type Connections = ApiData<Api["connections"]["$get"]>;

export type ConnectionRemovalAction = { kind: "disconnect" | "revoke"; id: string };

type ConnectionAction = { kind: "invite"; email: string } | ConnectionRemovalAction;

export const connectionOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.connections(organizationId),
    queryFn: ({ signal }) =>
      readResult(api.connections.$get({ query: { organizationId } }, { init: { signal } })),
  });

export function useConnectionAction(organizationId: string) {
  return useInvalidatingMutation(
    async (action: ConnectionAction) => {
      switch (action.kind) {
        case "invite":
          return readResult(
            api.connections.invite.$post({ json: { organizationId, email: action.email } }),
          );
        case "disconnect":
          return readResult(
            api.connections.disconnect.$post({ json: { organizationId, connectionId: action.id } }),
          );
        case "revoke":
          return readResult(
            api.connections.revoke.$post({ json: { organizationId, invitationId: action.id } }),
          );
      }
    },
    (client, _result, action) =>
      invalidateConnections(client, organizationId, action.kind === "disconnect"),
  );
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
