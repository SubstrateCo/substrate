import type { RelatedGroup } from "@substrate/contracts/context/input";

import { infiniteQueryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getRelatedContext } from "@/api/context/links";

export type RelatedRecordGroup = Exclude<RelatedGroup, "messages">;

export const relatedRecordsOptions = (
  organizationId: string,
  entityId: string,
  group: RelatedRecordGroup,
) =>
  infiniteQueryOptions({
    queryKey: [...queryKeys.related(organizationId, entityId), group],
    meta: { refreshError: "Couldn’t refresh related records" },
    // SAFETY: The first page has no cursor; later pages use the server's opaque cursor.
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) => {
      const result = await getRelatedContext({
        data: { organizationId, entityId, group, cursor: pageParam, limit: 20 },
        signal,
      });
      return result[group] ?? { items: [], nextCursor: null };
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
