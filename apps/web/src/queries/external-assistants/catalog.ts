import { queryOptions } from "@tanstack/react-query";

import { listExternalAssistants } from "@/api/external-assistants/requests";
import { queryKeys } from "@/queries/keys";

export const externalAssistantsQueryOptions = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.externalAssistants(userId, organizationId),
    queryFn: ({ signal }) => listExternalAssistants(signal),
    meta: { refreshError: "Couldn’t refresh assistants" },
  });
