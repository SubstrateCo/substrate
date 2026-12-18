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
import { InboxSectionFrame } from "./inbox-section-frame";
import { isAccessFailure } from "@/api/access-failure";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { entityKinds } from "@/components/records/entity-kinds";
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

const emptyCopy = {
  all: { title: "No updates yet", description: undefined },
  unread: {
    title: "You’re all caught up",
    description: "Nothing new to read. Pending actions stay in Focus.",
  },
  filtered: {
    title: "No matching updates",
    description: "Try another filter to see more activity.",
  },
} as const;

export function InboxUpdates({
  items,
  state,
  filterMode,
  pending,
  onOpen,
  onRead,
  onShowAll,
  onRetry,
  paging,
}: {
  items: Notification[];
  state: ResourceStatus;
  filterMode: keyof typeof emptyCopy;
  pending: boolean;
  onOpen: (id: string) => void;
  onRead: (id: string, read: boolean) => void;
  onShowAll: () => void;
  onRetry: () => void;
  paging: { hasMore: boolean; loading: boolean; onMore: () => void };
}) {
  const unavailable = state === "unavailable";
  const empty = emptyCopy[filterMode];
  const days = Map.groupBy(items, (item) => formatDayLabel(item.createdAt));
  return (
    <InboxSectionFrame
      loading={state === "loading"}
      loadingLabel="Loading updates"
      failed={unavailable || state === "error"}
      errorTitle={unavailable ? "Updates unavailable" : "Couldn't load updates"}
      errorDescription={
        unavailable ? "Check that you still have access to this workspace." : undefined
      }
      onRetry={unavailable ? undefined : onRetry}
      empty={!items.length}
      emptyState={
        <ContentNotice
          icon={Inbox}
          title={empty.title}
          description={empty.description}
          action={
            filterMode !== "all" && (
              <Button variant="outline" size="sm" onClick={onShowAll}>
                Show all updates
              </Button>
            )
          }
        />
      }
      footer={
        paging.hasMore && (
          <div className="flex justify-self-center">
            <PendingButton
              variant="ghost"
              size="sm"
              pending={paging.loading}
              onClick={paging.onMore}
            >
              Show older
            </PendingButton>
          </div>
        )
      }
    >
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
    </InboxSectionFrame>
  );
}

function NotificationPlace({ item }: { item: Notification }) {
  const place = item.source.kind === "record" ? item.title : item.source.name;
  const PlaceIcon = item.entityType ? entityKinds[item.entityType].icon : undefined;
  return (
    <span className="inline-flex max-w-full items-center gap-1 align-bottom font-medium text-foreground">
      {PlaceIcon && <PlaceIcon aria-hidden="true" className="size-3.5 shrink-0" />}
      {!PlaceIcon && item.source.kind !== "record" && (
        <ConversationKindIcon
          kind={item.source.kind}
          private={item.source.private}
          className="size-3.5 shrink-0"
        />
      )}
      <span className="truncate">{place}</span>
    </span>
  );
}

function NotificationAccessLevel({ level }: { level?: Notification["accessLevel"] }) {
  if (!level) return null;
  return <p className="text-xs text-muted-foreground">{permissionLabels[level]}</p>;
}

function NotificationSummary({
  item,
  pending,
  onOpen,
  onRead,
}: {
  item: Notification;
  pending: boolean;
  onOpen: () => void;
  onRead: (read: boolean) => void;
}) {
  const summary = updateSummary(item);
  const place = item.source.kind === "record" ? item.title : item.source.name;
  const unread = item.unreadCount ?? (item.read ? 0 : 1);
  const label = [summary.people, summary.action, summary.place && place, summary.suffix]
    .filter(Boolean)
    .join(" ");
  const actorClassName = cn("text-left font-medium text-foreground", !item.read && "font-semibold");
  return (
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
          <Link {...item.link} className={actorClassName}>
            {summary.people}
          </Link>
        ) : (
          <span className={cn("block rounded-sm", actorClassName)}>{summary.people}</span>
        )}
      </Pressable>{" "}
      {summary.action}
      {summary.place && (
        <>
          {" "}
          {/* One unit, so the icon never wraps away from the place name. */}
          <NotificationPlace item={item} />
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
  const count = item.count ?? 1;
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
            <ActorAvatar actor={notificationActor(item)} size="md" />
          </ItemMedia>
          <ItemContent>
            {/* Inline text, so narrow screens wrap the sentence instead of cutting the name. */}
            <NotificationSummary item={item} pending={pending} onOpen={onOpen} onRead={onRead} />
            <NotificationAccessLevel level={item.accessLevel} />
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

function NotificationEventRow({ item, onOpen }: { item: Notification; onOpen: () => void }) {
  const summary = updateSummary(item);
  const summaryText = [summary.action, item.title, summary.suffix].filter(Boolean).join(" ");
  const linkText = isAccessNotification(item.kind) ? summaryText : item.excerpt || item.title;
  return (
    <li>
      <Item size="xs" alignment="start">
        <ItemMedia>
          <ActorAvatar actor={notificationActor(item)} size="xs" />
        </ItemMedia>
        <ItemContent>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{item.actorName}</span>
            <Timestamp value={item.createdAt} format="relative" />
          </div>
          {item.link ? (
            <Link
              {...item.link}
              onClick={onOpen}
              className="text-sm leading-relaxed wrap-anywhere underline-offset-4 hover:underline"
            >
              {linkText}
            </Link>
          ) : (
            <p className="text-sm leading-relaxed wrap-anywhere">{summaryText}</p>
          )}
          <NotificationAccessLevel level={item.accessLevel} />
        </ItemContent>
      </Item>
    </li>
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
              {rows.map((item) => (
                <NotificationEventRow
                  key={item.id}
                  item={notificationPresentation(organizationId, item)}
                  onOpen={onOpen}
                />
              ))}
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
