import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { AssignedWork } from "./inbox-assigned";
import { FocusDetail, InboxFocus } from "./inbox-focus";
import {
  focusItemId,
  notificationFilterInput,
  notificationPresentation,
  showsNotification,
  type NotificationFilters,
} from "./inbox-model";
import { InboxUpdates } from "./inbox-updates";
import { WorkConsoleLayout } from "@/components/agent-work/app/needs-you/work-console-layout";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { CheckCheck, X } from "lucide-react";
import { toast } from "sonner";

const unreadFilters: NotificationFilters = { status: { operator: "is", values: ["unread"] } };

const statuses = [
  { value: "unread", label: "Unread" },
  { value: "all", label: "All" },
  { value: "read", label: "Read" },
] as const;

const types = [
  { value: "all", label: "Everything" },
  { value: "mention", label: "Mentions" },
  { value: "reply", label: "Replies" },
  { value: "assignment", label: "Assignments" },
  { value: "message", label: "Messages" },
] as const;

type InboxSection = "focus" | "updates" | "assigned";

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
  const focusItems = [
    ...entries.map((entry) => ({ kind: "decision" as const, entry })),
    ...tasks.map((task) => ({ kind: "task" as const, task })),
  ];
  const focused = focusItems.find((item) => focusItemId(item) === selectedId);
  const change = useSetNotificationRead(organizationId);
  const readAll = useReadNotifications(organizationId);
  const mark = (id: string, read: boolean, quiet = false) => {
    const group = groups.get(id);
    if (!group || change.isPending) return;
    const target = { groupKey: id, through: group.newestCursor, read };
    change.mutate(target, {
      onSuccess: () => {
        if (quiet) return;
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
      pending={change.isPending}
      onOpen={(id) => {
        // Opening the source reads the update; the undo toast is only for explicit triage.
        if (groups.get(id)?.unreadCount) mark(id, true, true);
      }}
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
  if (section === "assigned") list = <AssignedWork today={today} />;
  const count = entries.length + tasks.length;
  const truncated = tasksEnabled && (dueState.data?.hasMore ?? false);
  const onFilters = (next: NotificationFilters) => {
    setFilters(next);
    back();
  };
  return (
    <PageLayout id="notifications" aria-label="Inbox">
      <PageContent className="max-md:pointer-coarse:[&_[data-size^=icon]]:min-w-11 max-md:pointer-coarse:[&_[data-slot=button]]:min-h-11 max-md:pointer-coarse:[&_[data-slot=select-trigger]]:min-h-11">
        <WorkConsoleLayout
          label="Inbox queue"
          header={
            <>
              <div className="flex shrink-0 items-center gap-2 border-b">
                <PageHeader
                  variant="pane"
                  bordered={false}
                  title="Inbox"
                  actions={
                    onClose && (
                      <IconAction label="Close inbox" onClick={onClose}>
                        <X aria-hidden="true" />
                      </IconAction>
                    )
                  }
                />
                <Tabs
                  value={section}
                  onValueChange={(value) => {
                    if (value === "focus" || value === "updates" || value === "assigned") {
                      setSection(value);
                      back();
                    }
                  }}
                >
                  <TabsList variant="line" aria-label="Inbox views">
                    <TabsTrigger value="focus">
                      Focus{" "}
                      {count > 0 && (
                        <span className="tabular-nums">
                          {count}
                          {truncated && "+"}
                        </span>
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="updates" aria-label="Updates">
                      Updates
                      {!unread.error && (unread.data?.unread ?? false) && (
                        <span
                          role="img"
                          aria-label="Unread updates"
                          className="size-1.5 shrink-0 rounded-full bg-primary"
                        />
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="assigned">Assigned</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {section === "updates" && (
                <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
                  <SegmentedControl
                    aria-label="Update status"
                    value={filters.status?.values[0] ?? "all"}
                    options={statuses}
                    onValueChange={(value) =>
                      onFilters({
                        ...filters,
                        status: value === "all" ? undefined : { operator: "is", values: [value] },
                      })
                    }
                  />
                  {/* Narrow screens put the type filter on its own scrolling row, below status and Read all. */}
                  <div className="order-last w-full overflow-x-auto md:order-none md:w-auto">
                    <SegmentedControl
                      aria-label="Update type"
                      value={filters.type?.values[0] ?? "all"}
                      options={types}
                      onValueChange={(value) =>
                        onFilters({
                          ...filters,
                          type: value === "all" ? undefined : { operator: "is", values: [value] },
                        })
                      }
                    />
                  </div>
                  <PendingButton
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    aria-label="Mark all as read"
                    pending={readAll.isPending}
                    disabled={!(unread.data?.unread ?? false)}
                    onClick={() =>
                      readAll.mutate(null, {
                        onError: (error) =>
                          toast.error(actionErrorMessage(error, "Couldn’t mark updates as read.")),
                      })
                    }
                  >
                    <CheckCheck aria-hidden="true" />
                    <span className="hidden sm:inline">Mark all as read</span>
                    <span className="sm:hidden">Read all</span>
                  </PendingButton>
                </div>
              )}
            </>
          }
          list={list}
          detail={
            section === "focus" &&
            focused && (
              <FocusDetail
                key={focusItemId(focused)}
                item={focused}
                organizationId={organizationId}
                onBack={back}
              />
            )
          }
        />
      </PageContent>
    </PageLayout>
  );
}
