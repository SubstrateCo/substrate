import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState, type MouseEvent } from "react";

import { notificationFilterInput, type NotificationFilters } from "./notification-filters";
import { NotificationGroupEvents } from "./notification-group-events";
import { notificationPresentation, showsNotification } from "./notification-presentation";
import { NotificationList as NotificationListView } from "@/components/context/notifications/notification-list-view";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { MyWork } from "@/components/records/my-work";
import { useOrganizationApps } from "@/components/workspace/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import {
  notificationGroupsOptions,
  notificationUnreadOptions,
  type GroupRead,
  type NotificationGroup,
} from "@/queries/context/notification-groups";
import { useReadNotifications } from "@/queries/context/notification-mutations";
import { useFirstPageOnLeave } from "@/queries/first-page";
import { toast } from "sonner";

function firstOccurrenceOfEachGroup(
  pages: readonly { items: readonly NotificationGroup[] }[],
  enabled: Parameters<typeof showsNotification>[1],
) {
  const groups = new Map<string, NotificationGroup>();
  for (const page of pages)
    for (const item of page.items)
      if (!groups.has(item.groupKey) && showsNotification(item, enabled))
        groups.set(item.groupKey, item);
  return groups;
}

export function NotificationList({ onClose }: { onClose?: () => void }) {
  const { organizationId } = useWorkspaceScope();
  const [filters, setFilters] = useState<NotificationFilters>({});
  const { filter, kinds } = notificationFilterInput(filters);
  const apps = useOrganizationApps();
  const options = notificationGroupsOptions(organizationId, filter, kinds);
  const feed = useInfiniteQuery(options);
  const unread = useQuery(notificationUnreadOptions(organizationId));
  useFirstPageOnLeave(options.queryKey);
  const resource = resourceState(feed);
  const read = useReadNotifications(organizationId);
  const markRead = (target: GroupRead) =>
    read.mutate(target, {
      onError: (error) =>
        toast.error(actionErrorMessage(error, "Couldn’t mark notifications as read. Try again.")),
    });
  const groups = firstOccurrenceOfEachGroup(resource.data?.pages ?? [], apps.enabled);
  const items = [...groups.values()].map((item) => ({
    ...notificationPresentation(organizationId, item),
    id: item.groupKey,
  }));
  const mark = (groupKey: string) => {
    const group = groups.get(groupKey);
    if (group && group.unreadCount > 0) markRead({ groupKey, through: group.newestCursor });
  };
  const open = (groupKey: string, event: MouseEvent<HTMLAnchorElement>) => {
    mark(groupKey);
    const modified = [event.metaKey, event.ctrlKey, event.shiftKey, event.altKey].some(Boolean);
    if (event.button !== 0 || modified) return;
    onClose?.();
  };
  return (
    <NotificationListView
      myWork={<MyWork />}
      state={resource.status}
      items={items}
      loading={feed.isPending}
      error={feed.error}
      filters={filters}
      onFilters={setFilters}
      hasUnread={unread.data?.unread === true}
      paging={{
        hasMore: feed.hasNextPage,
        loading: feed.isFetching,
        onMore: () => {
          if (!feed.isFetching) void feed.fetchNextPage();
        },
      }}
      readingAll={read.isPending && read.variables === null}
      onRetry={() => void (feed.isFetchNextPageError ? feed.fetchNextPage() : feed.refetch())}
      onRead={mark}
      onReadAll={() => markRead(null)}
      onOpen={(item, event) => open(item.id, event)}
      renderEvents={(item) => (
        <NotificationGroupEvents
          groupKey={item.id}
          kinds={kinds}
          onOpen={(_eventItem, event) => open(item.id, event)}
        />
      )}
      onClose={onClose}
    />
  );
}
