import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getInterface, getInterfacePeople, listInterfaces } from "@/api/interfaces/requests";

export const interfacesQueryOptions = (organizationId: string) =>
  ({
    queryKey: [...queryKeys.interfaces(organizationId), "list"],
    meta: { refreshError: "Couldn’t refresh interfaces" },
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      listInterfaces({ data: { organizationId }, signal }),
    retry: false,
  }) as const;
/** The people an owner can share an interface with. Outside the detail key, so hints skip it. */
export const interfacePeopleQueryOptions = (organizationId: string, interfaceId: string) =>
  queryOptions({
    queryKey: [...queryKeys.interfaces(organizationId), "people", interfaceId],
    queryFn: ({ signal }) => getInterfacePeople({ data: { organizationId, interfaceId }, signal }),
    retry: false,
  });
export const interfaceQueryOptions = (organizationId: string, interfaceId: string) =>
  ({
    queryKey: [...queryKeys.interfaces(organizationId), "interface", interfaceId],
    meta: { refreshError: "Couldn’t refresh interface" },
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getInterface({ data: { organizationId, interfaceId }, signal }),
    retry: false,
  }) as const;
