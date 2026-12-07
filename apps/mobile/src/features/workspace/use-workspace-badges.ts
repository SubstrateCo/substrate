import { needsYouCount } from "@substrate/contracts/agent-work/needs-you";

import { useQuery } from "@tanstack/react-query";

import { workspaceBadges } from "./badges";
import { useUnreadCounts } from "@/features/messaging/queries/conversations/use-conversations";
import type { QueryScope } from "@/queries/keys";
import { attentionOptions, needsYouOptions } from "@/queries/workspace/options";

/**
 * The tab bar's dots and the account's total, from the reads the web rail uses. Realtime hints
 * refresh each of them; `total` is the number for the operating system's icon badge.
 */
export function useWorkspaceBadges(scope: QueryScope) {
  const unread = useUnreadCounts(scope.organizationId);
  // An agent whose status is needs_you has work that the list shows, so no status read is needed.
  const needsYou = useQuery({
    ...needsYouOptions(scope),
    select: (data) => needsYouCount(data, undefined) > 0,
  });
  const attention = useQuery(attentionOptions(scope));
  return workspaceBadges({
    organizationId: scope.organizationId,
    unreadMessages: !unread.error && unread.data?.some((row) => row.badgeCount > 0),
    agentsNeedYou: !needsYou.error && needsYou.data,
    attention: attention.error ? undefined : attention.data,
  });
}
