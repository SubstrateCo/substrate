import type { Activity } from "@substrate/contracts/activity";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { recordActivityText } from "./activity-text";
import { isAccessFailure } from "@/api/access-failure";
import { ActivityLog } from "@/components/context/activity/activity-log";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useSectionOpen } from "@/components/records/panel/record-panel-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { recordActivityOptions } from "@/queries/records/activity";
import { Unlink } from "lucide-react";

export function RecordActivity({
  entityId,
  label = "Activity",
  visible = true,
  describe = recordActivityText,
}: {
  entityId: string;
  label?: string;
  /** Loads the activity only while it is shown. */
  visible?: boolean;
  /** What the actor did, after their name. */
  describe?: (item: Activity) => string;
}) {
  const { organizationId } = useWorkspaceScope();
  // A folded Activity section reads nothing until the person opens it.
  const shown = useSectionOpen("activity") && visible;
  const options = recordActivityOptions(organizationId, entityId);
  const query = useInfiniteQuery({ ...options, enabled: shown });
  useFirstPageOnLeave(options.queryKey);
  const items = resourceState(query).data?.pages.flatMap((page) => page.items) ?? [];
  const conversations = useQuery({
    ...conversationsQueryOptions(organizationId),
    enabled: shown && items.some((item) => item.source),
  });
  const unavailable = isAccessFailure(query.error);
  return (
    <ActivityLog
      label={label}
      items={items.map((item) => {
        const conversation =
          item.source &&
          conversations.data?.find((entry) => entry.id === item.source?.conversationId);
        return {
          id: item.id,
          action: item.action,
          text: describe(item),
          actor: actorIdentity({
            type: item.actor.type,
            name: item.actor.displayName,
            image: item.actor.image,
            avatar: item.actor.avatar,
          }),
          createdAt: item.createdAt,
          source: item.source
            ? {
                link: messageLink(
                  organizationId,
                  item.source.conversationId,
                  item.source.messageId,
                ),
                conversationName: item.source.conversationName,
                conversationKind: conversation?.kind,
                private: conversation?.private,
              }
            : null,
        };
      })}
      loading={shown && query.isPending}
      error={query.error}
      onRetry={() => {
        if (query.isFetchNextPageError) void query.fetchNextPage();
        else void query.refetch();
      }}
      notice={
        unavailable && (
          <ContentNotice
            variant="compact"
            icon={Unlink}
            title="Activity unavailable"
            description="You may no longer have access to this record’s activity."
          />
        )
      }
      more={
        query.hasNextPage && (
          <PendingButton
            variant="outline"
            size="sm"
            className="mt-2"
            pending={query.isFetching && !query.isPending}
            onClick={() => {
              if (!query.isFetching) void query.fetchNextPage();
            }}
          >
            Load more activity
          </PendingButton>
        )
      }
    />
  );
}
