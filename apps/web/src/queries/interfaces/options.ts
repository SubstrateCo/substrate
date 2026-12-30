import type { PermissionLevel } from "@substrate/contracts/access/levels";

import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { recordKeys } from "../records/keys";
import {
  getInterfaceSnapshot,
  listInterfaces,
  previewInterfaceShare,
  shareInterface,
} from "@/api/interfaces/requests";
import { searchRelationPeople } from "@/api/relation-values";

export const interfacesQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: recordKeys.interface.list(organizationId),
    meta: { refreshError: "Couldn’t refresh interfaces" },
    queryFn: async ({ signal }) =>
      (await listInterfaces({ data: { organizationId }, signal })).interfaces,
    retry: false,
  });

export const interfaceSnapshotQueryOptions = (organizationId: string, interfaceId: string) =>
  queryOptions({
    queryKey: recordKeys.interface.detail(organizationId, interfaceId),
    meta: { refreshError: "Couldn’t refresh interface" },
    queryFn: ({ signal }) =>
      getInterfaceSnapshot({ data: { organizationId, interfaceId }, signal }),
    retry: false,
  });

export const interfaceSharePreviewQueryOptions = (
  organizationId: string,
  interfaceId: string,
  actorEntityId: string,
) =>
  queryOptions({
    queryKey: [
      ...queryKeys.interfaces(organizationId),
      "share-preview",
      interfaceId,
      actorEntityId,
    ] as const,
    queryFn: ({ signal }) =>
      previewInterfaceShare({ data: { organizationId, interfaceId, actorEntityId }, signal }),
    staleTime: 0,
    retry: false,
  });

export const interfaceSharePeopleQueryOptions = (organizationId: string, query: string) =>
  queryOptions({
    queryKey: [...queryKeys.interfaces(organizationId), "share-people", query] as const,
    queryFn: ({ signal }) =>
      searchRelationPeople({ data: { organizationId, query, limit: 50 }, signal }),
    retry: false,
  });

/** Cancels in-flight reads and removes cached private interface snapshots for the workspace or one interface. */
export async function invalidateInterfacePrivateData(
  client: QueryClient,
  organizationId: string,
  interfaceId?: string,
) {
  const keys = interfaceId
    ? [
        interfaceSnapshotQueryOptions(organizationId, interfaceId).queryKey,
        [...queryKeys.interfaces(organizationId), "share-preview", interfaceId] as const,
      ]
    : [queryKeys.interfaces(organizationId)];
  await Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey })));
  for (const queryKey of keys) client.removeQueries({ queryKey });
  await client.invalidateQueries({ queryKey: interfacesQueryOptions(organizationId).queryKey });
}

export function useShareInterface(organizationId: string, interfaceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { actorEntityId: string; level: PermissionLevel | null }) =>
      shareInterface({
        data: {
          organizationId,
          interfaceId,
          requestId: crypto.randomUUID(),
          actorEntityId: input.actorEntityId,
          level: input.level,
        },
      }),
    onSuccess: async (_, variables) => {
      await Promise.all([
        client.invalidateQueries({
          queryKey: queryKeys.resourceAccess(organizationId, interfaceId),
        }),
        client.invalidateQueries({
          queryKey: interfaceSnapshotQueryOptions(organizationId, interfaceId).queryKey,
        }),
        client.invalidateQueries({
          queryKey: interfaceSharePreviewQueryOptions(
            organizationId,
            interfaceId,
            variables.actorEntityId,
          ).queryKey,
        }),
        client.invalidateQueries({
          queryKey: interfacesQueryOptions(organizationId).queryKey,
        }),
      ]);
    },
  });
}
