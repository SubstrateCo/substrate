import type { NotificationGroupKey } from "@substrate/contracts/context/notification-groups";

import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { FocusDetail, InboxFocus } from "./inbox-focus";
import {
  focusItemId,
  notificationFilterInput,
  notificationPresentation,
  showsNotification,
  type FocusItem,
  type NotificationFilters,
} from "./inbox-model";
import { InboxUpdates } from "./inbox-updates";
import { InboxZero } from "./inbox-zero";
import { InboxZeroSettings } from "./inbox-zero-settings";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { FilterBar, type FilterField } from "@/components/filters";
import { PageTabBar, PageToolbar, WorkConsoleLayout } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useChangeClock } from "@/hooks/timing/use-change-clock";
import { attentionEntries } from "@/lib/agent-work/attention/inbox";
import { formatDateOnly } from "@/lib/format/date";
import { resourceState } from "@/lib/resource-state";
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import { agentStatusOptions, needsYouOptions } from "@/queries/agent-work/server";
import { useAccessRequestDecision } from "@/queries/attention/access-requests";
import { attentionOptions, focusOptions } from "@/queries/attention/options";
import {
  notificationGroupsOptions,
  notificationUnreadOptions,
  type NotificationGroup,
} from "@/queries/context/notifications/groups";
import {
  useReadNotifications,
  useSetNotificationRead,
} from "@/queries/context/notifications/mutations";
import { useConfigureInboxZero, useInboxZero } from "@/queries/inbox-zero";
import { queryKeys } from "@/queries/keys";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { useRealtimeLive } from "@/queries/realtime/health";
import { CheckCheck, ListFilter, Mail } from "lucide-react";
import { toast } from "sonner";

const unreadFilters: NotificationFilters = { status: { operator: "is", values: ["unread"] } };

function InboxCount({ count }: { count: number }) {
  return (
    <CountBadge className={count ? "px-1" : "bg-muted px-1 text-muted-foreground"}>
      {count}
    </CountBadge>
  );
}

const updateFields: readonly FilterField<"status" | "type">[] = [
  {
    id: "status",
    label: "Status",
    icon: Mail,
    kind: "option",
    operators: ["is"],
    options: [
      { value: "unread", label: "Unread" },
      { value: "read", label: "Read" },
    ],
  },
  {
    id: "type",
    label: "Type",
    icon: ListFilter,
    kind: "option",
    operators: ["is"],
    multiple: true,
    options: [
      { value: "mention", label: "Mentions" },
      { value: "reply", label: "Replies" },
      { value: "reaction", label: "Reactions" },
      { value: "assignment", label: "Assignments" },
      { value: "update", label: "Record updates" },
      { value: "access", label: "Access changes" },
      { value: "message", label: "Messages" },
    ],
  },
];

export type InboxSection = "focus" | "updates" | "zero";

function InboxViews({
  section,
  onChange,
  count,
  total,
  unread,
}: {
  section: InboxSection;
  onChange: (section: InboxSection) => void;
  count: number;
  total?: number;
  unread: boolean;
}) {
  const desktop = useMinWidth("md");
  const views = [
    { value: "focus", label: "Focus", badge: count > 0 && <InboxCount count={count} /> },
    {
      value: "updates",
      label: "Updates",
      badge: unread && (
        <span
          role="img"
          aria-label="Unread updates"
          className="size-1.5 shrink-0 rounded-full bg-primary"
        />
      ),
    },
    {
      value: "zero",
      label: "Inbox Zero",
      badge: total !== undefined && <InboxCount count={total} />,
    },
  ] as const;
  if (!desktop)
    return (
      <div role="group" aria-label="Inbox views" className="grid grid-cols-3 gap-1 px-3 py-1">
        {views.map(({ value, label, badge }) => (
          <Button
            key={value}
            variant="ghost"
            size="selection"
            aria-label={value === "updates" ? "Updates" : undefined}
            aria-pressed={section === value}
            onClick={() => onChange(value)}
          >
            <span className="inline-flex items-center gap-1.5 text-xs">
              {label}
              {value !== "updates" && badge}
            </span>
            {value === "updates" && badge}
          </Button>
        ))}
      </div>
    );
  return (
    <Tabs
      variant="line"
      listLayout="fill"
      value={section}
      onValueChange={(value) => {
        const next = views.find((view) => view.value === value);
        if (next) onChange(next.value);
      }}
    >
      <PageTabBar>
        <TabsList aria-label="Inbox views">
          {views.map(({ value, label, badge }) => (
            <TabsTrigger
              key={value}
              value={value}
              aria-label={value === "updates" ? label : undefined}
            >
              {label} {badge}
            </TabsTrigger>
          ))}
        </TabsList>
      </PageTabBar>
    </Tabs>
  );
}

function useFocusQueue(userId: string, organizationId: string, live: boolean) {
  const apps = useOrganizationApps();
  const needsYou = useQuery(needsYouOptions(userId, organizationId, live));
  const focus = useQuery(focusOptions(userId, organizationId, live));
  const needsState = resourceState(needsYou);
  const focusState = resourceState(focus);
  const focusData = focusState.data;
  const needingAgents = useNeedsYouAgents(
    needsState.data,
    useQuery(agentStatusOptions(userId, organizationId, live)),
  );
  const entries = attentionEntries(needsState.data, needingAgents);
  const {
    accessRequests = [],
    routines = [],
    invitations = [],
    updates = [],
    work = [],
  } = focusData ?? {};
  const focusError =
    (needsState.error !== null && needsState.data === undefined) ||
    (focusState.error !== null && focusState.data === undefined);
  return {
    canComplete: focus.isSuccess && focus.fetchStatus === "idle",
    updates,
    queue: {
      accessRequests,
      routines,
      invitations,
      work: apps.enabled("tasks") ? work : [],
      entries,
      loading: needsYou.isPending || focus.isPending,
      error: focusError,
      onRetry: () => {
        void needsYou.refetch();
        void focus.refetch();
      },
    },
  };
}

function selectedFocusItem(
  {
    accessRequests,
    entries,
    routines,
    work,
    invitations,
  }: ReturnType<typeof useFocusQueue>["queue"],
  selectedId?: string,
) {
  if (!selectedId) return;
  const focusItems: FocusItem[] = [
    ...accessRequests.map((request) => ({ kind: "access" as const, request })),
    ...entries.map((entry) => ({ kind: "decision" as const, entry })),
    ...routines.map((routine) => ({ kind: "routine" as const, routine })),
    ...work.map((work) => ({ kind: "work" as const, work })),
    ...invitations.map((invitation) => ({
      kind: "invitation" as const,
      invitation,
    })),
  ];
  return focusItems.find((item) => focusItemId(item) === selectedId);
}

function useNotificationRead(
  organizationId: string,
  groups: readonly NotificationGroup[],
  live: boolean,
  refreshFocus: () => Promise<void>,
) {
  const apps = useOrganizationApps();
  const activeGroups = new Map<NotificationGroupKey, NotificationGroup>();
  for (const item of groups) {
    if (!activeGroups.has(item.groupKey) && showsNotification(item, apps.enabled))
      activeGroups.set(item.groupKey, item);
  }
  const change = useSetNotificationRead(organizationId);
  const opened = useSetNotificationRead(organizationId);
  const pending = change.isPending || opened.isPending;
  const refreshAfterRead = () => (live ? undefined : refreshFocus());
  const mark = (id: NotificationGroupKey, read: boolean, quiet = false) => {
    const group = activeGroups.get(id);
    if (!group || read === (group.unreadCount === 0)) return;
    if (pending && !quiet) return;
    if (change.isPending && change.variables.groupKey === id) return;
    if (opened.isPending && opened.variables.groupKey === id) return;
    const target = { groupKey: id, through: group.newestCursor, read };
    const mutation = quiet ? opened : change;
    mutation.mutate(target, {
      onSuccess: () => {
        void refreshAfterRead();
        if (quiet) return;
        toast.success(read ? "Marked as read" : "Marked as unread", {
          action: {
            label: "Undo",
            onClick: () =>
              change.mutate(
                { ...target, read: !read },
                {
                  onSuccess: () => void refreshAfterRead(),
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
  const open = (id: NotificationGroupKey) => {
    if (activeGroups.get(id)?.unreadCount) mark(id, true, true);
  };
  return {
    mark,
    open,
    pending,
    items: Array.from(activeGroups.values(), (item) => ({
      ...notificationPresentation(organizationId, item),
      id: item.groupKey,
    })),
  };
}

function useUpdatesFeed(organizationId: string, enabled: boolean) {
  const [filters, setFilters] = useState<NotificationFilters>(unreadFilters);
  const { filter, kinds } = notificationFilterInput(filters);
  const options = notificationGroupsOptions(organizationId, filter, kinds);
  const feed = useInfiniteQuery({ ...options, enabled });
  useFirstPageOnLeave(options.queryKey);
  const { data, status } = resourceState(feed);
  const filterMode = kinds || filter === "read" ? "filtered" : filter;
  return {
    filters,
    setFilters,
    groups: data?.pages.flatMap((page) => page.items) ?? [],
    props: {
      kinds,
      filterMode,
      state: status,
      onShowAll: () => setFilters({}),
      onRetry: () => void feed.refetch(),
      paging: {
        hasMore: feed.hasNextPage,
        loading: feed.isFetchingNextPage,
        disabled: feed.isFetching,
        onMore: () => {
          if (!feed.isFetching) void feed.fetchNextPage();
        },
      },
    },
  } as const;
}

function useInboxSections(
  userId: string,
  organizationId: string,
  live: boolean,
  tab?: InboxSection,
) {
  const attention = useQuery(attentionOptions(userId, organizationId, live));
  const unread = useQuery(notificationUnreadOptions(organizationId));
  const [chosenSection, setChosenSection] = useState<InboxSection>();
  const zero = useInboxZero(organizationId, true);
  useFirstPageOnLeave(queryKeys.inboxZero(organizationId));
  const zeroPage = resourceState(zero).data?.pages[0];
  const chosen = tab ?? chosenSection;
  const section: InboxSection = chosen ?? (zeroPage?.config.defaultView ? "zero" : "focus");
  const canReadAll = !!unread.data?.unread;
  return {
    section,
    setChosenSection,
    zero,
    zeroConfig: section === "zero" ? zeroPage?.config : undefined,
    loading: !chosen && zero.isPending,
    canReadAll,
    views: {
      count:
        attention.data?.organizations.find((row) => row.organizationId === organizationId)?.count ??
        0,
      total: zeroPage?.total,
      unread: !unread.error && canReadAll,
    },
  };
}

export function NotificationList({
  tab,
  onTabChange,
}: {
  tab?: InboxSection;
  onTabChange?: (tab: InboxSection) => void;
} = {}) {
  const { userId, organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const live = useRealtimeLive(organizationId);
  const { section, setChosenSection, zero, zeroConfig, loading, views, canReadAll } =
    useInboxSections(userId, organizationId, live, tab);
  const configureZero = useConfigureInboxZero(organizationId);
  const [selectedId, setSelectedId] = useState<string>();
  const feed = useUpdatesFeed(organizationId, section === "updates");
  const accessDecision = useAccessRequestDecision(userId, organizationId);
  const today = formatDateOnly(new Date(useChangeClock().now));
  const { canComplete, queue, updates } = useFocusQueue(userId, organizationId, live);
  const focused = selectedFocusItem(queue, section === "focus" ? selectedId : undefined);
  const readAll = useReadNotifications(organizationId);
  const refreshFocus = () => client.invalidateQueries({ queryKey: queryKeys.attention(userId) });
  const groups = section === "updates" ? feed.groups : updates;
  const { items, pending, open, mark } = useNotificationRead(
    organizationId,
    groups,
    live,
    refreshFocus,
  );
  const back = () => setSelectedId(undefined);
  let list: ReactNode;
  if (loading) {
    list = <LoadingState label="Loading your inbox" variant="compact" />;
  } else if (section === "updates") {
    list = (
      <InboxUpdates items={items} {...feed.props} pending={pending} onOpen={open} onRead={mark} />
    );
  } else if (section === "focus") {
    list = (
      <InboxFocus
        {...queue}
        messages={items}
        today={today}
        selectedId={selectedId}
        onSelect={(item) => setSelectedId(focusItemId(item))}
        messagePending={pending}
        onOpenMessage={open}
        onReadMessage={mark}
      />
    );
  } else {
    list = <InboxZero key={organizationId} query={zero} />;
  }
  return (
    <WorkConsoleLayout
      label="Inbox queue"
      header={
        <>
          <PageHeader
            variant="pane"
            title="Inbox"
            mobileSearch={section !== "zero"}
            actions={
              zeroConfig && (
                <InboxZeroSettings
                  key={`${organizationId}:${zeroConfig.sources.map((source) => source.id).join(",")}`}
                  config={zeroConfig}
                  configure={configureZero}
                />
              )
            }
          />
          <InboxViews
            section={section}
            {...views}
            onChange={(next) => {
              (onTabChange ?? setChosenSection)(next);
              back();
            }}
          />
          {section === "updates" && (
            <PageToolbar variant="pane">
              <div className="min-w-0 flex-1">
                <FilterBar
                  aria-label="Update filters"
                  fields={updateFields}
                  value={feed.filters}
                  onValueChange={(next) => {
                    feed.setFilters(next);
                    back();
                  }}
                  clearable={false}
                />
              </div>
              <div className="ml-auto flex shrink-0">
                <PendingButton
                  variant="ghost"
                  size="sm"
                  aria-label="Mark all as read"
                  pending={readAll.isPending}
                  disabled={!canReadAll}
                  onClick={() => readAll.mutate(null)}
                >
                  <CheckCheck aria-hidden="true" />
                  <span className="hidden sm:inline">Mark all as read</span>
                  <span className="sm:hidden">Read all</span>
                </PendingButton>
              </div>
            </PageToolbar>
          )}
        </>
      }
      list={list}
      detail={
        focused && (
          <FocusDetail
            key={focusItemId(focused)}
            item={focused}
            onCompleted={
              canComplete
                ? () => {
                    back();
                    void refreshFocus();
                  }
                : undefined
            }
            onBack={back}
            decidingAccess={accessDecision.isPending}
            onAccessDecision={(accessRequestId, decision) =>
              accessDecision.mutate(
                { accessRequestId, decision },
                {
                  onSuccess: () =>
                    setSelectedId((current) =>
                      current === `access:${accessRequestId}` ? undefined : current,
                    ),
                },
              )
            }
          />
        )
      }
    />
  );
}
