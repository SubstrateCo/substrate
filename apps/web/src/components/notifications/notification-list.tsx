import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { AssignedWork } from "./inbox-assigned";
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
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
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
import { queryKeys } from "@/queries/keys";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { useRealtimeLive } from "@/queries/realtime/health";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { CheckCheck, ListFilter, Mail } from "lucide-react";
import { toast } from "sonner";

const unreadFilters: NotificationFilters = { status: { operator: "is", values: ["unread"] } };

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

type InboxSection = "focus" | "updates" | "assigned";

export function NotificationList() {
  const { userId, organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const desktop = useMinWidth("md");
  const client = useQueryClient();
  const [section, setSection] = useState<InboxSection>("focus");
  const [selectedId, setSelectedId] = useState<string>();
  const [filters, setFilters] = useState<NotificationFilters>(unreadFilters);
  const { filter, kinds } = notificationFilterInput(filters);
  const options = notificationGroupsOptions(organizationId, filter, kinds);
  const feed = useInfiniteQuery({ ...options, enabled: section === "updates" });
  useFirstPageOnLeave(options.queryKey);
  const unread = useQuery(notificationUnreadOptions(organizationId));
  const live = useRealtimeLive(organizationId);
  const needsYou = useQuery(needsYouOptions(userId, organizationId, live));
  const focus = useQuery(focusOptions(userId, organizationId, live));
  const accessDecision = useAccessRequestDecision(userId, organizationId);
  const attention = useQuery(attentionOptions(userId, organizationId, live));
  const today = formatDateOnly(new Date(useChangeClock().now));
  const feedState = resourceState(feed);
  const needsState = resourceState(needsYou);
  const focusData = resourceState(focus).data;
  const needingAgents = useNeedsYouAgents(
    needsState.data,
    useQuery(agentStatusOptions(userId, organizationId, live)),
  );
  const entries = attentionEntries(needsState.data, needingAgents);
  const dedupe = (list: readonly NotificationGroup[]) => {
    const shown = new Map<string, NotificationGroup>();
    for (const item of list)
      if (!shown.has(item.groupKey) && showsNotification(item, apps.enabled))
        shown.set(item.groupKey, item);
    return shown;
  };
  const groups = dedupe((feedState.data?.pages ?? []).flatMap((page) => page.items));
  const focusGroups = dedupe(focusData?.updates ?? []);
  const present = (shown: Map<string, NotificationGroup>) =>
    [...shown.values()].map((item) => ({
      ...notificationPresentation(organizationId, item),
      id: item.groupKey,
    }));
  const focusItems: FocusItem[] = [
    ...(focusData?.accessRequests ?? []).map((request) => ({ kind: "access" as const, request })),
    ...entries.map((entry) => ({ kind: "decision" as const, entry })),
    ...(focusData?.routines ?? []).map((routine) => ({ kind: "routine" as const, routine })),
    ...(focusData?.work ?? []).map((work) => ({ kind: "work" as const, work })),
    ...(focusData?.invitations ?? []).map((invitation) => ({
      kind: "invitation" as const,
      invitation,
    })),
  ];
  const focused = focusItems.find((item) => focusItemId(item) === selectedId);
  const change = useSetNotificationRead(organizationId);
  const readAll = useReadNotifications(organizationId);
  const refreshFocus = () => client.invalidateQueries({ queryKey: queryKeys.attention(userId) });
  const refreshAfterRead = () => (live ? undefined : refreshFocus());
  const complete = useTaskUpdate(
    organizationId,
    focused?.kind === "work" ? focused.work.location : "",
    { errorMessage: "Couldn’t complete the task." },
  );
  const mark = (id: string, read: boolean, quiet = false) => {
    const group = groups.get(id) ?? focusGroups.get(id);
    if (!group || change.isPending) return;
    const target = { groupKey: id, through: group.newestCursor, read };
    change.mutate(target, {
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
  const back = () => setSelectedId(undefined);
  const open = (id: string) => {
    if ((groups.get(id) ?? focusGroups.get(id))?.unreadCount) mark(id, true, true);
  };
  let filterMode: "all" | "unread" | "filtered" = "all";
  if (filter === "unread" && !kinds) filterMode = "unread";
  else if (filter !== "all" || !!kinds) filterMode = "filtered";
  const focusError = (needsYou.isError && !needsYou.data) || (focus.isError && !focus.data);
  const count =
    attention.data?.organizations.find((row) => row.organizationId === organizationId)?.count ?? 0;
  let list = <AssignedWork today={today} />;
  if (section === "updates") {
    list = (
      <InboxUpdates
        items={present(groups)}
        state={feedState.status}
        filterMode={filterMode}
        pending={change.isPending}
        onOpen={open}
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
  } else if (section === "focus") {
    list = (
      <InboxFocus
        entries={entries}
        routines={focusData?.routines ?? []}
        messages={present(focusGroups)}
        work={focusData?.work ?? []}
        invitations={focusData?.invitations ?? []}
        accessRequests={focusData?.accessRequests ?? []}
        today={today}
        selectedId={selectedId}
        onSelect={(item) => setSelectedId(focusItemId(item))}
        messagePending={change.isPending}
        onOpenMessage={open}
        onReadMessage={mark}
        loading={needsYou.isPending || focus.isPending}
        error={focusError}
        onRetry={() => {
          void needsYou.refetch();
          void focus.refetch();
        }}
      />
    );
  }
  return (
    <WorkConsoleLayout
      label="Inbox queue"
      header={
        <>
          <PageHeader variant="pane" title="Inbox" mobileSearch />
          {!desktop ? (
            <div
              role="group"
              aria-label="Inbox views"
              className="grid grid-cols-3 gap-1 px-3 py-1"
            >
              {(
                [
                  ["focus", "Focus"],
                  ["updates", "Updates"],
                  ["assigned", "Assigned"],
                ] as const
              ).map(([view, label]) => (
                <Button
                  key={view}
                  variant="ghost"
                  size="selection"
                  aria-label={view === "updates" ? "Updates" : undefined}
                  aria-pressed={section === view}
                  onClick={() => {
                    setSection(view);
                    back();
                  }}
                >
                  <span className="text-xs">
                    {label}
                    {view === "focus" && count > 0 && (
                      <span className="tabular-nums"> {count}</span>
                    )}
                  </span>
                  {view === "updates" && !unread.error && (unread.data?.unread ?? false) && (
                    <span
                      role="img"
                      aria-label="Unread updates"
                      className="size-1.5 shrink-0 rounded-full bg-primary"
                    />
                  )}
                </Button>
              ))}
            </div>
          ) : (
            <Tabs
              variant="line"
              listLayout="fill"
              value={section}
              onValueChange={(value) => {
                if (value === "focus" || value === "updates" || value === "assigned") {
                  setSection(value);
                  back();
                }
              }}
            >
              <PageTabBar>
                <TabsList aria-label="Inbox views">
                  <TabsTrigger value="focus">
                    Focus {count > 0 && <span className="tabular-nums">{count}</span>}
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
              </PageTabBar>
            </Tabs>
          )}
          {section === "updates" && (
            <PageToolbar variant="pane">
              <div className="min-w-0 flex-1">
                <FilterBar
                  aria-label="Update filters"
                  fields={updateFields}
                  value={filters}
                  onValueChange={(next) => {
                    setFilters(next);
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
                  disabled={!(unread.data?.unread ?? false)}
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
        section === "focus" &&
        focused && (
          <FocusDetail
            key={focusItemId(focused)}
            item={focused}
            completing={complete.isPending}
            onComplete={(work) =>
              complete.mutate(
                { taskEntityId: work.entityId, status: "completed" },
                {
                  onSuccess: () => {
                    back();
                    void refreshFocus();
                  },
                },
              )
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
