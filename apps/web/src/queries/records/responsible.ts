import type { ContextTargetType } from "@substrate/contracts/context/input";

import { infiniteQueryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getResponsibleRecords } from "@/api/context/links";

export const responsibleRecordsOptions = (organizationId: string, entityType: ContextTargetType) =>
  infiniteQueryOptions({
    queryKey: [...queryKeys.responsible(organizationId), entityType],
    // SAFETY: The first page has no cursor; later pages use the server's cursor for this type.
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) => {
      const result = await getResponsibleRecords({
        data: { organizationId, entityType, after: pageParam, limit: 20 },
        signal,
      });
      return (
        result.groups.find((group) => group.entityType === entityType) ?? {
          items: [],
          nextCursor: null,
        }
      );
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
