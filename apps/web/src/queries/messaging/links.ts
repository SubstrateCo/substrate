import { readResult } from "@substrate/contracts/http-result";

import { queryOptions } from "@tanstack/react-query";

import { api } from "@/api/client";
import { queryKeys } from "@/queries/keys";

export const conversationLinksOptions = (
  organizationId: string,
  conversationId: string,
  beforeMessageId?: string,
) =>
  queryOptions({
    queryKey: [...queryKeys.conversationLinks(organizationId, conversationId), beforeMessageId],
    meta: { refreshError: "Couldn’t refresh links" },
    queryFn: ({ signal }) =>
      readResult(
        api.messaging.links.$get(
          { query: { organizationId, conversationId, beforeMessageId } },
          { init: { signal } },
        ),
      ),
  });
