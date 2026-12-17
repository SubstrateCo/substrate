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
import { WorkConsoleLayout } from "@/components/agent-work/app/needs-you/work-console-layout";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FilterBar, type FilterField } from "@/components/filters";
import { PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { ControlTarget } from "@/components/ui/control-target";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useChangeClock } from "@/hooks/timing/use-change-clock";
import { attentionEntries } from "@/lib/agent-work/attention/inbox";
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
  // Only the day is shown, so the clock moves at midnight (hourly as a backstop), not each minute.
  const now = new Date(useChangeClock().now);
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const feedState = resourceState(feed);
  const needsState = resourceState(needsYou);
  const focusState = resourceState(focus);
  const needingAgents = useNeedsYouAgents(
    needsState.data,
    useQuery(agentStatusOptions(userId, organizationId, live)),
  );
  const entries = attentionEntries(needsState.data, needingAgents);
  const presented = (list: readonly NotificationGroup[]) => {
    const shown = new Map<string, NotificationGroup>();
    for (const item of list)
      if (!shown.has(item.groupKey) && showsNotification(item, apps.enabled))
        shown.set(item.groupKey, item);
    return shown;
  };
  const groups = presented((feedState.data?.pages ?? []).flatMap((page) => page.items));
  const focusGroups = presented(focusState.data?.updates ?? []);
  const present = (shown: Map<string, NotificationGroup>) =>
    [...shown.values()].map((item) => ({
      ...notificationPresentation(organizationId, item),
      id: item.groupKey,
    }));
  const items = present(groups);
  const focusItems: FocusItem[] = [
    ...(focusState.data?.accessRequests ?? []).map((request) => ({
      kind: "access" as const,
      request,
    })),
    ...entries.map((entry) => ({ kind: "decision" as const, entry })),
    ...(focusState.data?.routines ?? []).map((routine) => ({ kind: "routine" as const, routine })),
    ...(focusState.data?.work ?? []).map((work) => ({ kind: "work" as const, work })),
    ...(focusState.data?.invitations ?? []).map((invitation) => ({
      kind: "invitation" as const,
      invitation,
    })),
  ];
  const focused = focusItems.find((item) => focusItemId(item) === selectedId);
  const change = useSetNotificationRead(organizationId);
  const readAll = useReadNotifications(organizationId);
  const refreshFocus = () => client.invalidateQueries({ queryKey: queryKeys.attention(userId) });
  const refreshFocusAfterRead = () => (live ? undefined : refreshFocus());
  const complete = useTaskUpdate(
    organizationId,
    focused?.kind === "work" ? (focused.work.location ?? "") : "",
  );
  const mark = (id: string, read: boolean, quiet = false) => {
    const group = groups.get(id) ?? focusGroups.get(id);
    if (!group || change.isPending) return;
    const target = { groupKey: id, through: group.newestCursor, read };
    change.mutate(target, {
      onSuccess: () => {
        void refreshFocusAfterRead();
        if (quiet) return;
        toast.success(read ? "Marked as read" : "Marked as unread", {
          action: {
            label: "Undo",
            onClick: () =>
              change.mutate(
                { ...target, read: !read },
                {
                  onSuccess: () => void refreshFocusAfterRead(),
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
  const updates = (
    <InboxUpdates
      items={items}
      state={feedState.status}
      unreadOnly={filter === "unread" && !kinds}
      filtered={filter !== "all" || !!kinds}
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
  let list = updates;
  if (section === "focus")
    list = (
      <InboxFocus
        entries={entries}
        routines={focusState.data?.routines ?? []}
        messages={present(focusGroups)}
        work={focusState.data?.work ?? []}
        invitations={focusState.data?.invitations ?? []}
        accessRequests={focusState.data?.accessRequests ?? []}
        today={today}
        selectedId={selectedId}
        onSelect={(item) => setSelectedId(focusItemId(item))}
        messagePending={change.isPending}
        onOpenMessage={open}
        onReadMessage={mark}
        loading={needsYou.isPending || focus.isPending}
        error={(needsYou.isError && !needsYou.data) || (focus.isError && !focus.data)}
        organizationId={organizationId}
        onRetry={() => {
          void needsYou.refetch();
          void focus.refetch();
        }}
      />
    );
  if (section === "assigned") list = <AssignedWork today={today} />;
  const count =
    attention.data?.organizations.find((row) => row.organizationId === organizationId)?.count ?? 0;
  const onFilters = (next: NotificationFilters) => {
    setFilters(next);
    back();
  };
  return (
    <PageLayout id="notifications" aria-label="Inbox">
      <ControlTarget asChild mode="phone">
        <PageContent>
          <WorkConsoleLayout
            label="Inbox queue"
            header={
              <>
                <PageHeader variant="pane" title="Inbox" mobileSearch />
                <div className="shrink-0 border-b px-3">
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
                    <div className="grid h-8 w-full md:w-fit">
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
                    </div>
                  </Tabs>
                </div>
                {section === "updates" && (
                  <div className="flex items-start gap-2 border-b px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <FilterBar
                        aria-label="Update filters"
                        fields={updateFields}
                        value={filters}
                        onValueChange={onFilters}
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
                        onClick={() =>
                          readAll.mutate(null, {
                            onError: (error) =>
                              toast.error(
                                actionErrorMessage(error, "Couldn’t mark updates as read."),
                              ),
                          })
                        }
                      >
                        <CheckCheck aria-hidden="true" />
                        <span className="hidden sm:inline">Mark all as read</span>
                        <span className="sm:hidden">Read all</span>
                      </PendingButton>
                    </div>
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
                  completing={complete.isPending}
                  onComplete={(work) =>
                    complete.mutate(
                      { taskEntityId: work.entityId, status: "completed" },
                      {
                        onSuccess: () => {
                          back();
                          void refreshFocus();
                        },
                        onError: (error) =>
                          toast.error(actionErrorMessage(error, "Couldn’t complete the task.")),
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
                        onError: (error) =>
                          toast.error(
                            actionErrorMessage(error, "Couldn’t decide this access request."),
                          ),
                      },
                    )
                  }
                />
              )
            }
          />
        </PageContent>
      </ControlTarget>
    </PageLayout>
  );
}
