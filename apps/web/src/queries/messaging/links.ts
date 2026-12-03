import { queryOptions } from "@tanstack/react-query";

import { listConversationLinks } from "@/api/messaging/links";
import { queryKeys } from "@/queries/keys";

export const conversationLinksOptions = (
  organizationId: string,
  conversationId: string,
  beforeMessageId?: string,
) =>
  queryOptions({
    queryKey: [...queryKeys.conversationLinks(organizationId, conversationId), beforeMessageId],
    queryFn: ({ signal }) =>
      listConversationLinks({
        data: { organizationId, conversationId, beforeMessageId },
        signal,
      }),
  });
