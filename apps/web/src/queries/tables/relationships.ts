import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { tableRelationships } from "@/api/tables/requests";

export const tableRelationshipsOptions = (organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.tables(organizationId), "list", "relationships"],
    meta: { refreshError: "Couldn’t refresh table relationships" },
    queryFn: ({ signal }) => tableRelationships({ data: { organizationId }, signal }),
    retry: false,
    gcTime: 0,
  });
