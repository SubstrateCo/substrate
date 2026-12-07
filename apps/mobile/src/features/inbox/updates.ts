import { notificationKinds } from "@substrate/contracts/notifications/alerts";
import {
  notificationFilterInput,
  showsNotification,
} from "@substrate/contracts/notifications/inbox";

import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useState } from "react";

import { inboxQueries } from "./queries";
import { useReadAllNotifications, useSetNotificationRead } from "./reads";
import type { NotificationGroup } from "./requests";
import { errorText } from "@/features/records/format";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";

export type UpdateStatus = "unread" | "all" | "read";
export type UpdateType = "all" | (typeof notificationKinds)[number];

/** The groups to show, once each, without those of apps the workspace turned off. */
export function useShownGroups(scope: QueryScope) {
  const apps = useWorkspaceApps(scope);
  return (list: readonly NotificationGroup[]) => {
    const shown = new Map<string, NotificationGroup>();
    for (const item of list)
      if (!shown.has(item.groupKey) && showsNotification(item, apps.enabled))
        shown.set(item.groupKey, item);
    return shown;
  };
}

/** The Updates feed with its filters. It reads only while `active`. */
export function useUpdatesFeed(scope: QueryScope, active: boolean) {
  const [status, setStatus] = useState<UpdateStatus>("unread");
  const [type, setType] = useState<UpdateType>("all");
  const { filter, kinds } = notificationFilterInput({
    status: { values: [status] },
    type: type === "all" ? undefined : { values: [type] },
  });
  const options = inboxQueries.groups(scope, filter, kinds);
  const feed = useInfiniteQuery({ ...options, enabled: active });
  // A refetch reads every cached page again, one request each. As on the web, leaving the feed
  // keeps only its first page; the tab stays mounted, so leaving is `active` turning off.
  const client = useQueryClient();
  const queryKey = options.queryKey;
  useEffect(() => {
    if (active) return;
    const data = client.getQueryData(queryKey);
    if (!data || data.pages.length < 2) return;
    const { dataUpdatedAt } = client.getQueryState(queryKey) ?? {};
    client.setQueryData(
      queryKey,
      { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) },
      { updatedAt: dataUpdatedAt },
    );
  }, [active, client, queryKey]);
  const unread = useQuery(inboxQueries.unread(scope));
  const shown = useShownGroups(scope);
  const groups = shown((feed.data?.pages ?? []).flatMap((page) => page.items));
  return {
    status,
    type,
    setStatus,
    setType,
    showAll: () => {
      setStatus("all");
      setType("all");
    },
    feed,
    groups,
    unreadOnly: filter === "unread" && !kinds,
    filtered: filter !== "all" || !!kinds,
    /** Whether the workspace has unread updates: the tab's dot and Mark all as read. */
    hasUnread: !unread.error && (unread.data?.unread ?? false),
  };
}

/**
 * Reads and unreads updates. Triage from a row or a swipe shows "Marked as read" with Undo;
 * opening an update reads it quietly.
 */
export function useUpdateReads(scope: QueryScope) {
  const change = useSetNotificationRead(scope);
  const readAll = useReadAllNotifications(scope);
  const mark = (group: NotificationGroup | undefined, read: boolean, quiet = false) => {
    if (!group || change.isPending) return;
    const feedback = captureToast();
    const target = { groupKey: group.groupKey, through: group.newestCursor, read };
    change.mutate(target, {
      onSuccess: () => {
        if (quiet) return;
        feedback.success(read ? "Marked as read" : "Marked as unread", {
          action: {
            label: "Undo",
            onClick: () =>
              change.mutate(
                { ...target, read: !read },
                {
                  onError: (error) =>
                    feedback.error(
                      errorText(error instanceof Error ? error : null, "Couldn’t undo. Try again."),
                    ),
                },
              ),
          },
        });
      },
      onError: (error) =>
        feedback.error(
          errorText(
            error instanceof Error ? error : null,
            "Couldn’t update this notification. Try again.",
          ),
        ),
    });
  };
  return {
    pending: change.isPending,
    mark,
    /** Opening an update's source reads it; the undo toast is only for explicit triage. */
    open: (group: NotificationGroup | undefined) => {
      if (group?.unreadCount) mark(group, true, true);
    },
    readAll: {
      pending: readAll.isPending,
      run: () => {
        const feedback = captureToast();
        readAll.mutate(null, {
          onError: (error) =>
            feedback.error(
              errorText(error instanceof Error ? error : null, "Couldn’t mark updates as read."),
            ),
        });
      },
    },
  };
}
