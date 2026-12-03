import { queryOptions } from "@tanstack/react-query";

import { getLinkMetadata } from "@/api/links/metadata";
import { queryKeys } from "@/queries/keys";

export const linkMetadataOptions = (organizationId: string, href: string) =>
  queryOptions({
    queryKey: queryKeys.linkMetadata(organizationId, href),
    queryFn: ({ signal }) => getLinkMetadata({ data: { organizationId, href }, signal }),
    staleTime: 5 * 60_000,
    retry: false,
  });
