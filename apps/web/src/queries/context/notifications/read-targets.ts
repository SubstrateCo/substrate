import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryOptions } from "../../auth/session";
import { queryKeys } from "../../keys";
import { domainTargets } from "../../targets";

export function notificationReaderId(client: QueryClient) {
  return client.getQueryData(sessionQueryOptions().queryKey)?.user.id;
}

export function notificationReadTargets(organizationId: string, userId: string | undefined) {
  const targets = domainTargets("notifications", organizationId);
  if (userId)
    targets.push(
      { queryKey: queryKeys.attention(userId), exact: true },
      { queryKey: queryKeys.attentionFocus(userId, organizationId), exact: true },
    );
  return targets;
}
