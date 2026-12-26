import { readResult } from "@substrate/contracts/http-result";

import { queryOptions } from "@tanstack/react-query";

import { api, type Api, type ApiData } from "@/api/client";
import { queryKeys } from "@/queries/keys";

export type Connections = ApiData<Api["connections"]["$get"]>;

export const connectionOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.connections(organizationId),
    queryFn: ({ signal }) =>
      readResult(api.connections.$get({ query: { organizationId } }, { init: { signal } })),
  });
