import { queryOptions } from "@tanstack/react-query";

import { listConnections } from "@/api/connections";
import { queryKeys } from "@/queries/keys";

export const connectionOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.connections(organizationId),
    queryFn: ({ signal }) => listConnections({ data: { organizationId }, signal }),
  });
