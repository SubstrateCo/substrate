import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { FocusDetail, InboxFocus } from "./inbox-focus";
import { focusItemId } from "./inbox-model";
import { InboxUpdateDetail } from "./updates/inbox-update-detail";
import { InboxUpdateFilters } from "./updates/inbox-update-filters";
import { InboxUpdates } from "./updates/inbox-updates";
import { InboxView, type InboxSection } from "./inbox-view";
import { notificationFilterInput, type NotificationFilters } from "./notification-filters";
import { notificationPresentation, showsNotification } from "./notification-presentation";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { MyWork } from "@/components/records/related/my-work";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { attentionEntries } from "@/lib/agent-work/attention/inbox";
import { resourceState } from "@/lib/resource-state";
import { needsYouOptions } from "@/queries/agent-work/server";
import {
  notificationGroupsOptions,
  notificationUnreadOptions,
  type NotificationGroup,
} from "@/queries/context/notifications/groups";
import {
  useReadNotifications,
  useSetNotificationRead,
} from "@/queries/context/notifications/mutations";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { taskAttentionOptions } from "@/queries/tasks/options";
import { toast } from "sonner";

const unreadFilters: NotificationFilters = { status: { operator: "is", values: ["unread"] } };

export function NotificationList({ onClose }: { onClose?: () => void }) {
  const { userId, organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const tasksEnabled = apps.enabled("tasks");
  const [section, setSection] = useState<InboxSection>("focus");
  const [selectedId, setSelectedId] = useState<string>();
  const [filters, setFilters] = useState<NotificationFilters>(unreadFilters);
  const { filter, kinds } = notificationFilterInput(filters);
  const options = notificationGroupsOptions(organizationId, filter, kinds);
  const feed = useInfiniteQuery({ ...options, enabled: section === "updates" });
  useFirstPageOnLeave(options.queryKey);
  const unread = useQuery(notificationUnreadOptions(organizationId));
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const now = new Date(useNow(true, 60_000));
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const due = useQuery({
    ...taskAttentionOptions(organizationId, today),
    enabled: tasksEnabled,
  });
  const feedState = resourceState(feed);
  const needsState = resourceState(needsYou);
  const dueState = resourceState(due);
  const entries = attentionEntries(needsState.data);
  const tasks = tasksEnabled ? (dueState.data?.items ?? []) : [];
  const groups = new Map<string, NotificationGroup>();
  for (const page of feedState.data?.pages ?? [])
    for (const item of page.items)
      if (!groups.has(item.groupKey) && showsNotification(item, apps.enabled))
        groups.set(item.groupKey, item);
  const items = [...groups.values()].map((item) => ({
    ...notificationPresentation(organizationId, item),
    id: item.groupKey,
  }));
  const selected = items.find((item) => item.id === selectedId);
  const focusItems = [
    ...entries.map((entry) => ({ kind: "decision" as const, entry })),
    ...tasks.map((task) => ({ kind: "task" as const, task })),
  ];
  const focused = focusItems.find((item) => focusItemId(item) === selectedId);
  const change = useSetNotificationRead(organizationId);
  const readAll = useReadNotifications(organizationId);
  const mark = (id: string, read: boolean) => {
    const group = groups.get(id);
    if (!group || change.isPending) return;
    const target = { groupKey: id, through: group.newestCursor, read };
    change.mutate(target, {
      onSuccess: () => {
        toast.success(read ? "Marked as read" : "Marked as unread", {
          action: {
            label: "Undo",
            onClick: () =>
              change.mutate(
                { ...target, read: !read },
                {
                  onError: (error) =>
                    toast.error(actionErrorMessage(error, "Couldn’t undo. Try again.")),
                },
              ),
          },
        });
      },
      onError: (error) =>
        toast.error(actionErrorMessage(error, "Couldn’t update this notification. Try again.")),
    });
  };
  const back = () => setSelectedId(undefined);
  const updates = (
    <InboxUpdates
      items={items}
      state={feedState.status}
      unreadOnly={filter === "unread" && !kinds}
      filtered={filter !== "all" || !!kinds}
      selectedId={selectedId}
      pending={change.isPending}
      onSelect={setSelectedId}
      onRead={mark}
      onShowAll={() => setFilters({})}
      onRetry={() => void feed.refetch()}
      paging={{
        hasMore: feed.hasNextPage,
        loading: feed.isFetching,
        onMore: () => {
          if (!feed.isFetching) void feed.fetchNextPage();
        },
      }}
    />
  );
  let list = updates;
  if (section === "focus")
    list = (
      <InboxFocus
        entries={entries}
        tasks={tasks}
        today={today}
        selectedId={selectedId}
        onSelect={(item) => setSelectedId(focusItemId(item))}
        loading={needsYou.isPending || (tasksEnabled && due.isPending)}
        error={needsYou.isError || (tasksEnabled && due.isError)}
        hasMore={dueState.data?.hasMore ?? false}
        organizationId={organizationId}
        onRetry={() => {
          void needsYou.refetch();
          if (tasksEnabled) void due.refetch();
        }}
      />
    );
  if (section === "assigned")
    list = (
      <div className="mx-auto w-full max-w-3xl">
        <MyWork />
      </div>
    );
  return (
    <InboxView
      section={section}
      onSection={(next) => {
        setSection(next);
        back();
      }}
      count={entries.length + tasks.length}
      truncated={tasksEnabled && (dueState.data?.hasMore ?? false)}
      onClose={onClose}
      toolbar={
        section === "updates" && (
          <InboxUpdateFilters
            filters={filters}
            onFilters={(next) => {
              setFilters(next);
              back();
            }}
            readingAll={readAll.isPending}
            hasUnread={unread.data?.unread ?? false}
            onReadAll={() =>
              readAll.mutate(null, {
                onError: (error) =>
                  toast.error(actionErrorMessage(error, "Couldn’t mark updates as read.")),
              })
            }
          />
        )
      }
      list={list}
      detail={
        section === "focus"
          ? focused && (
              <FocusDetail
                key={focusItemId(focused)}
                item={focused}
                organizationId={organizationId}
                onBack={back}
              />
            )
          : selected && (
              <InboxUpdateDetail
                key={selected.id}
                item={selected}
                onBack={back}
                onRead={(read) => mark(selected.id, read)}
                pending={change.isPending}
              />
            )
      }
    />
  );
}
