import { Fragment, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { ContentNotice } from "../../feedback/content-notice";
import { ErrorState } from "../../feedback/error-state";
import { PendingButton } from "../../feedback/pending-button";
import { notificationFilterFields, type NotificationFilters } from "./notification-filters";
import { NotificationItem, NotificationRowsLoading, type Notification } from "./notification-item";
import { ListBody } from "@/components/feedback/list-body";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { FilterBar } from "@/components/filters";
import { PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDayLabel } from "@/lib/format/date";
import { listPhase, type ListPhase, type ResourceStatus } from "@/lib/resource-state";
import { Bell, CheckCheck, X } from "lucide-react";

function dayLabeled(items: Notification[]) {
  let previous = "";
  return items.map((item) => {
    const day = formatDayLabel(item.createdAt);
    const label = day === previous ? null : day;
    previous = day;
    return { item, label };
  });
}

function moveBetweenRows(event: KeyboardEvent<HTMLUListElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step || !(event.target instanceof HTMLElement) || event.target.tagName !== "A") return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("li > div a[href]")];
  const target = event.target;
  const current = rows.findIndex((row) => row === target);
  const next = current < 0 ? undefined : rows[current + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}

export function NotificationList({
  items,
  state,
  loading,
  error,
  filters,
  onFilters,
  hasUnread,
  paging,
  readingAll,
  onRetry,
  onRead,
  onReadAll,
  onOpen,
  onClose,
  renderEvents,
}: {
  items: Notification[];
  state: ResourceStatus;
  loading: boolean;
  error?: Error | null;
  filters: NotificationFilters;
  onFilters: (filters: NotificationFilters) => void;
  hasUnread: boolean;
  paging: { hasMore: boolean; loading: boolean; onMore: () => void };
  readingAll: boolean;
  onRetry: () => void;
  onRead: (id: string) => void;
  onReadAll: () => void;
  onOpen: (item: Notification, event: MouseEvent<HTMLAnchorElement>) => void;
  onClose?: () => void;
  renderEvents: (item: Notification) => ReactNode;
}) {
  const phase = listPhase({ items, loading, error });
  return (
    <PageLayout id="notifications" aria-label="Notifications">
      <PageContent>
        <div
          role="region"
          aria-label="Notification feed"
          aria-busy={loading}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="shrink-0 border-b px-6 pt-6 pb-4">
            <div className="flex w-full flex-col gap-6">
              <PageHeader
                title="Notifications"
                actions={
                  <>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex">
                          <PendingButton
                            size="sm"
                            variant="ghost"
                            pending={readingAll}
                            disabled={!hasUnread || state === "unavailable"}
                            onClick={onReadAll}
                          >
                            <CheckCheck aria-hidden="true" /> Mark all as read
                          </PendingButton>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        Mark all your notifications in this workspace as read, including those not
                        shown.
                      </TooltipContent>
                    </Tooltip>
                    {onClose && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Close notifications"
                            onClick={onClose}
                          >
                            <X aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Close notifications</TooltipContent>
                      </Tooltip>
                    )}
                  </>
                }
              />
              <FilterBar
                aria-label="Notification filters"
                fields={notificationFilterFields}
                value={filters}
                onValueChange={onFilters}
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            <div className="flex min-h-full w-full flex-col gap-4">
              <NotificationFeedBody
                phase={phase}
                unavailable={state === "unavailable"}
                onRetry={onRetry}
                empty={
                  <EmptyNotificationFeed
                    unreadOnly={
                      filters.status?.values[0] === "unread" && !filters.type?.values.length
                    }
                    filtered={!!filters.status || !!filters.type}
                    onShowAll={() => onFilters({})}
                  />
                }
              >
                {(rows) => (
                  <>
                    <ul
                      aria-label="Notification activity"
                      className="-mx-3 flex flex-col gap-px"
                      onKeyDown={moveBetweenRows}
                    >
                      {dayLabeled(rows).map(({ item, label }) => (
                        <Fragment key={item.id}>
                          {label && (
                            <li
                              role="presentation"
                              className="px-3 pt-6 pb-2 text-xs font-medium text-muted-foreground first:pt-0"
                            >
                              {label}
                            </li>
                          )}
                          <NotificationItem
                            item={item}
                            onRead={() => onRead(item.id)}
                            onOpen={(event) => onOpen(item, event)}
                            renderEvents={() => renderEvents(item)}
                          />
                        </Fragment>
                      ))}
                    </ul>
                    {paging.hasMore && (
                      <PendingButton
                        variant="ghost"
                        size="sm"
                        className="self-center"
                        pending={paging.loading}
                        onClick={paging.onMore}
                      >
                        Show older
                      </PendingButton>
                    )}
                  </>
                )}
              </NotificationFeedBody>
            </div>
          </div>
        </div>
      </PageContent>
    </PageLayout>
  );
}

function NotificationFeedBody({
  phase,
  unavailable,
  onRetry,
  empty,
  children,
}: {
  phase: ListPhase<Notification>;
  unavailable: boolean;
  onRetry: () => void;
  empty: ReactNode;
  children: (items: Notification[]) => ReactNode;
}) {
  return (
    <ListBody
      phase={phase}
      loading={
        <div className="-mx-3">
          <NotificationRowsLoading label="Loading notifications" />
        </div>
      }
      error={
        unavailable ? (
          <ErrorState
            title="Notifications unavailable"
            description="Check that you still have access to this workspace."
          />
        ) : (
          <ErrorState title="Couldn’t load notifications" onRetry={onRetry} />
        )
      }
      empty={empty}
      stale={<StaleNotice title="Notifications may be out of date." onRetry={onRetry} />}
    >
      {children}
    </ListBody>
  );
}

function EmptyNotificationFeed({
  unreadOnly,
  filtered,
  onShowAll,
}: {
  unreadOnly: boolean;
  filtered: boolean;
  onShowAll: () => void;
}) {
  let title = "No notifications yet";
  let description = "Mentions, replies, and tasks assigned to you will show up here.";
  if (unreadOnly) {
    title = "You’re all caught up";
    description = "Nothing new since you last looked.";
  } else if (filtered) {
    title = "No matching notifications";
    description = "Try changing or clearing your filters.";
  }
  return (
    <ContentNotice
      icon={Bell}
      title={title}
      description={description}
      action={
        filtered && (
          <Button variant="outline" size="sm" onClick={onShowAll}>
            {unreadOnly ? "Show all" : "Clear filters"}
          </Button>
        )
      }
    />
  );
}
