import { queryOptions, skipToken } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getInterface, listInterfaces } from "@/api/interfaces/requests";

export const interfacesQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.interfaces(organizationId), "list"],
    queryFn: ({ signal }) => listInterfaces({ data: { organizationId }, signal }),
    retry: false,
  });
export const interfaceQueryOptions = (organizationId: string, interfaceId?: string) =>
  queryOptions({
    queryKey: [...queryKeys.interfaces(organizationId), "interface", interfaceId],
    queryFn: interfaceId
      ? ({ signal }) => getInterface({ data: { organizationId, interfaceId }, signal })
      : skipToken,
    retry: false,
  });
