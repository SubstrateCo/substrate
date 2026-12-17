import { permissionLabels } from "@substrate/contracts/access/levels";
import { isAccessNotification } from "@substrate/contracts/notifications/alerts";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef, useState, type CSSProperties, type ReactNode } from "react";

import { InboxGroups } from "./inbox-groups";
import {
  notificationActor,
  notificationPresentation,
  showsNotification,
  updateSummary,
  type Notification,
} from "./inbox-model";
import { isAccessFailure } from "@/api/access-failure";
import { entityKinds } from "@/components/records/entity-kinds";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { emphasisVariants } from "@/components/layout/emphasis";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatDayLabel } from "@/lib/format/date";
import { listPhase, type ResourceStatus } from "@/lib/resource-state";
import { notificationGroupEventsOptions } from "@/queries/context/notifications/groups";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { cn } from "cn";
import { Check, ChevronRight, Inbox, Mail } from "lucide-react";

export function InboxUpdates({
  items,
  state,
  unreadOnly,
  filtered,
  pending,
  onOpen,
  onRead,
  onShowAll,
  onRetry,
  paging,
}: {
  items: Notification[];
  state: ResourceStatus;
  unreadOnly: boolean;
  filtered: boolean;
  pending: boolean;
  onOpen: (id: string) => void;
  onRead: (id: string, read: boolean) => void;
  onShowAll: () => void;
  onRetry: () => void;
  paging: { hasMore: boolean; loading: boolean; onMore: () => void };
}) {
  if (state === "loading") return <LoadingState label="Loading updates" variant="compact" />;
  if (state === "unavailable")
    return (
      <ErrorState
        title="Updates unavailable"
        description="Check that you still have access to this workspace."
      />
    );
  if (state === "error") return <ErrorState title="Couldn't load updates" onRetry={onRetry} />;
  let emptyTitle = "No updates yet";
  let emptyDescription: string | undefined;
  if (filtered) {
    emptyTitle = unreadOnly ? "You’re all caught up" : "No matching updates";
    emptyDescription = unreadOnly
      ? "Nothing new to read. Pending actions stay in Focus."
      : "Try another filter to see more activity.";
  }
  const days = Map.groupBy(items, (item) => formatDayLabel(item.createdAt));
  return (
    <div
      className={cn(
        "w-full min-w-0 gap-4",
        items.length ? "grid content-start" : "flex flex-1 flex-col",
      )}
    >
      {!items.length ? (
        <ContentNotice
          icon={Inbox}
          title={emptyTitle}
          description={emptyDescription}
          action={
            filtered && (
              <Button variant="outline" size="sm" onClick={onShowAll}>
                Show all updates
              </Button>
            )
          }
        />
      ) : (
        <InboxGroups
          label="Notification activity"
          groups={Array.from(days, ([label, rows]) => ({ label, items: rows }))}
        >
          {(item) => (
            <InboxUpdateRow
              key={item.id}
              item={item}
              pending={pending}
              onOpen={() => onOpen(item.id)}
              onRead={(read) => onRead(item.id, read)}
            />
          )}
        </InboxGroups>
      )}
      {paging.hasMore && (
        <div className="flex justify-self-center">
          <PendingButton variant="ghost" size="sm" pending={paging.loading} onClick={paging.onMore}>
            Show older
          </PendingButton>
        </div>
      )}
    </div>
  );
}

export function InboxUpdateRow({
  item,
  onOpen,
  onRead,
  pending,
}: {
  item: Notification;
  onOpen: () => void;
  onRead: (read: boolean) => void;
  pending: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const actor = notificationActor(item);
  const summary = updateSummary(item);
  const source = item.source;
  const place = source.kind === "record" ? item.title : source.name;
  const PlaceIcon = item.entityType ? entityKinds[item.entityType].icon : undefined;
  const unread = item.unreadCount ?? (item.read ? 0 : 1);
  const count = item.count ?? 1;
  const label = [summary.people, summary.action, summary.place && place, summary.suffix]
    .filter(Boolean)
    .join(" ");
  return (
    <li className="min-w-0">
      <SwipeUpdate
        onRead={(read) => {
          if (!pending && read !== item.read) onRead(read);
        }}
      >
        <Item data-unread={!item.read || undefined} wrap="never" alignment="start">
          <ItemMedia>
            <span
              aria-hidden="true"
              className={cn("size-1.5 rounded-full bg-primary", item.read && "invisible")}
            />
            <ActorAvatar actor={actor} size="md" />
          </ItemMedia>
          <ItemContent>
            {/* Inline text, so narrow screens wrap the sentence instead of cutting the name. */}
            <p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
              {/* Stretch the link over the row, so expand and read controls stay separate buttons. */}
              <Pressable
                asChild={!!item.link}
                focus="stretched"
                data-inbox-row
                aria-label={`${label}${item.read ? "" : ", unread"}`}
                onClick={onOpen}
                onKeyDown={(event) => {
                  const modified = event.metaKey || event.ctrlKey || event.altKey;
                  if (pending || modified) return;
                  if (event.key === "r" || event.key === "u") {
                    event.preventDefault();
                    onRead(event.key === "r");
                  }
                }}
              >
                {item.link ? (
                  <Link
                    {...item.link}
                    className={cn(
                      "text-left font-medium text-foreground",
                      !item.read && emphasisVariants({ reason: "unread" }),
                    )}
                  >
                    {summary.people}
                  </Link>
                ) : (
                  <span
                    className={cn(
                      "block rounded-sm text-left font-medium text-foreground",
                      !item.read && emphasisVariants({ reason: "unread" }),
                    )}
                  >
                    {summary.people}
                  </span>
                )}
              </Pressable>{" "}
              {summary.action}
              {summary.place && (
                <>
                  {" "}
                  {/* One unit, so the icon never wraps away from the place name. */}
                  <span className="inline-flex max-w-full items-center gap-1 align-bottom font-medium text-foreground">
                    {PlaceIcon ? (
                      <PlaceIcon aria-hidden="true" className="size-3.5 shrink-0" />
                    ) : (
                      source.kind !== "record" && (
                        <ConversationKindIcon
                          kind={source.kind}
                          private={source.private}
                          className="size-3.5 shrink-0"
                        />
                      )
                    )}
                    <span className="truncate">{place}</span>
                  </span>
                </>
              )}
              {unread > 1 && (
                <>
                  {" "}
                  <CountBadge aria-label={`${unread} new updates`} className="align-text-bottom">
                    {unread}
                  </CountBadge>
                </>
              )}
              {summary.suffix && <> {summary.suffix}</>}
              <span className="text-xs sm:hidden">
                {" · "}
                <Timestamp value={item.createdAt} format="relative" />
              </span>
            </p>
            {item.accessLevel && (
              <p className="text-xs text-muted-foreground">{permissionLabels[item.accessLevel]}</p>
            )}
            {item.excerpt && (
              <p
                className={cn(
                  "line-clamp-2 w-fit max-w-3xl rounded-md bg-inset px-2.5 py-1.5 text-sm/relaxed wrap-anywhere whitespace-pre-wrap",
                  item.read && "text-muted-foreground",
                )}
              >
                {item.excerpt}
              </p>
            )}
            {count > 1 && (
              <Collapsible open={expanded} onOpenChange={setExpanded} asChild>
                <div className="group/events relative z-10 min-w-0">
                  <span className="-ml-2 inline-flex shrink-0">
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="disclosure" size="xs">
                        <ChevronRight
                          aria-hidden="true"
                          className="transition-transform duration-150 ease-out group-data-[state=open]/events:rotate-90 motion-reduce:transition-none"
                        />
                        {expanded ? "Hide updates" : `Show all ${count} updates`}
                      </Button>
                    </CollapsibleTrigger>
                  </span>
                  <CollapsibleContent>
                    <NotificationGroupEvents groupKey={item.id} onOpen={onOpen} />
                  </CollapsibleContent>
                </div>
              </Collapsible>
            )}
          </ItemContent>
          <div className="relative z-10 shrink-0">
            <ItemActions>
              <span className="text-xs text-muted-foreground max-sm:hidden">
                <Timestamp value={item.createdAt} format="relative" />
              </span>
              <RowActions label="Update actions">
                <RowAction
                  label={item.read ? "Mark as unread" : "Mark as read"}
                  disabled={pending}
                  onClick={() => onRead(!item.read)}
                >
                  {item.read ? <Mail aria-hidden="true" /> : <Check aria-hidden="true" />}
                </RowAction>
              </RowActions>
            </ItemActions>
          </div>
        </Item>
      </SwipeUpdate>
    </li>
  );
}

function SwipeUpdate({
  children,
  onRead,
}: {
  children: ReactNode;
  onRead: (read: boolean) => void;
}) {
  const start = useRef<{ x: number; y: number; horizontal?: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [offset, setOffset] = useState(0);
  const position: CSSProperties & { "--swipe-offset": string } = {
    "--swipe-offset": `${offset}px`,
  };
  return (
    <div
      className="relative min-w-0 touch-pan-y overflow-hidden rounded-lg"
      onPointerDown={(event) => {
        if (event.pointerType !== "touch" || event.isPrimary === false) return;
        start.current = { x: event.clientX, y: event.clientY };
        suppressClick.current = false;
      }}
      onPointerMove={(event) => {
        const origin = start.current;
        if (!origin) return;
        const x = event.clientX - origin.x;
        const y = event.clientY - origin.y;
        if (origin.horizontal === undefined && Math.max(Math.abs(x), Math.abs(y)) > 12) {
          origin.horizontal = Math.abs(x) > Math.abs(y) * 1.5;
          if (origin.horizontal) event.currentTarget.setPointerCapture(event.pointerId);
        }
        if (origin.horizontal) setOffset(Math.max(-120, Math.min(120, x)));
      }}
      onPointerUp={(event) => {
        const origin = start.current;
        const delta = origin ? event.clientX - origin.x : 0;
        suppressClick.current = origin?.horizontal === true;
        if (origin?.horizontal && Math.abs(delta) >= 80) onRead(delta > 0);
        start.current = null;
        setOffset(0);
      }}
      onPointerCancel={() => {
        start.current = null;
        setOffset(0);
      }}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
      }}
    >
      {offset !== 0 && (
        <div
          aria-hidden="true"
          className={cn(
            "absolute inset-0 flex items-center gap-2 bg-inset px-4 text-xs text-muted-foreground",
            offset < 0 && "flex-row-reverse",
          )}
        >
          {offset > 0 ? <Check className="size-4" /> : <Mail className="size-4" />}
          {offset > 0 ? "Read" : "Unread"}
        </div>
      )}
      <div className="group/row relative translate-x-(--swipe-offset) bg-surface" style={position}>
        {children}
      </div>
    </div>
  );
}

function NotificationGroupEvents({ groupKey, onOpen }: { groupKey: string; onOpen: () => void }) {
  const { organizationId } = useWorkspaceScope();
  const options = notificationGroupEventsOptions(organizationId, groupKey);
  const events = useInfiniteQuery(options);
  useFirstPageOnLeave(options.queryKey);
  const apps = useOrganizationApps();
  const items = (events.data?.pages ?? []).flatMap((page) =>
    page.items.filter((item) => showsNotification(item, apps.enabled)),
  );
  const retry = () =>
    void (events.isFetchNextPageError ? events.fetchNextPage() : events.refetch());
  return (
    <div className="flex flex-col gap-2">
      <ListBody
        phase={listPhase({ items, loading: events.isPending, error: events.error })}
        loading={<LoadingState label="Loading events" variant="compact" />}
        error={
          isAccessFailure(events.error) ? (
            <ContentNotice
              title="Events unavailable"
              description="You may no longer have access to this activity."
            />
          ) : (
            <ErrorState variant="compact" title="Couldn’t load events" onRetry={retry} />
          )
        }
        empty={<ContentNotice title="No events available" />}
      >
        {(rows) => (
          <>
            <ul aria-label="Group events" className="flex flex-col gap-px">
              {rows.map((item) => {
                const view = notificationPresentation(organizationId, item);
                return (
                  <li key={item.id}>
                    <Item size="xs" alignment="start">
                      <ItemMedia>
                        <ActorAvatar actor={notificationActor(view)} size="xs" />
                      </ItemMedia>
                      <ItemContent>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          <span>{view.actorName}</span>
                          <Timestamp value={view.createdAt} format="relative" />
                        </div>
                        {view.link ? (
                          <Link
                            {...view.link}
                            onClick={onOpen}
                            className="text-sm leading-relaxed wrap-anywhere underline-offset-4 hover:underline"
                          >
                            {isAccessNotification(view.kind)
                              ? `${updateSummary(view).action} ${view.title} ${updateSummary(view).suffix ?? ""}`
                              : view.excerpt || view.title}
                          </Link>
                        ) : (
                          <p className="text-sm leading-relaxed wrap-anywhere">
                            {updateSummary(view).action} {view.title} {updateSummary(view).suffix}
                          </p>
                        )}
                        {view.accessLevel && (
                          <p className="text-xs text-muted-foreground">
                            {permissionLabels[view.accessLevel]}
                          </p>
                        )}
                      </ItemContent>
                    </Item>
                  </li>
                );
              })}
            </ul>
            {events.hasNextPage && (
              <div className="flex shrink-0 self-start">
                <PendingButton
                  variant="ghost"
                  size="sm"
                  pending={events.isFetchingNextPage}
                  onClick={() => {
                    if (!events.isFetching) void events.fetchNextPage();
                  }}
                >
                  Show older events
                </PendingButton>
              </div>
            )}
          </>
        )}
      </ListBody>
    </div>
  );
}
