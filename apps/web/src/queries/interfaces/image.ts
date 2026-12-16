import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { fetchInterfaceImage } from "@/lib/interfaces/image";

export const interfaceImageOptions = (
  organizationId: string,
  url: string,
  hosts: readonly string[],
) =>
  queryOptions({
    queryKey: [...queryKeys.interfaces(organizationId), "image", url, hosts],
    queryFn: ({ signal }) => fetchInterfaceImage(url, hosts, signal),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
