import { permissionLabels } from "@substrate/contracts/access/levels";
import type { NotificationGroupKey } from "@substrate/contracts/context/notification-groups";
import { isAccessNotification } from "@substrate/contracts/notifications/alerts";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef, useState, type CSSProperties, type ReactNode } from "react";

import {
  notificationActor,
  notificationPresentation,
  showsNotification,
  updateSummary,
  type Notification,
} from "./inbox-model";
import { InboxGroups, InboxLoadMore, InboxSectionFrame } from "./inbox-shell";
import { isAccessFailure } from "@/api/access-failure";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { entityKinds } from "@/components/records/entity-kinds";
import { useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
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

type UpdatesProps = {
  items: (Notification & { id: NotificationGroupKey })[];
  kinds?: string;
  state: ResourceStatus;
  filterMode: keyof typeof emptyCopy;
  pending: boolean;
  onOpen: (id: NotificationGroupKey) => void;
  onRead: (id: NotificationGroupKey, read: boolean) => void;
  onShowAll: () => void;
  onRetry: () => void;
  paging: { hasMore: boolean; loading: boolean; disabled: boolean; onMore: () => void };
};

export function InboxUpdates({
  items,
  kinds,
  state,
  filterMode,
  pending,
  onOpen,
  onRead,
  onShowAll,
  onRetry,
  paging,
}: UpdatesProps) {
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
      footer={<InboxLoadMore {...paging} label="Show older" />}
    >
      <InboxGroups
        label="Notification activity"
        groups={Array.from(days, ([label, rows]) => ({ label, items: rows }))}
      >
        {(item) => (
          <InboxUpdateRow
            key={item.id}
            item={item}
            kinds={kinds}
            pending={pending}
            onOpen={() => onOpen(item.id)}
            onRead={(read) => onRead(item.id, read)}
          />
        )}
      </InboxGroups>
    </InboxSectionFrame>
  );
}

type UpdateRowProps = {
  item: Notification & { id: NotificationGroupKey };
  kinds?: string;
  onOpen: () => void;
  onRead: (read: boolean) => void;
  pending: boolean;
};

function AccessLevel({ level }: { level: Notification["accessLevel"] }) {
  if (!level) return null;
  return <p className="text-xs text-muted-foreground">{permissionLabels[level]}</p>;
}

function UpdateSummary({ item, pending, onOpen, onRead }: UpdateRowProps) {
  const summary = updateSummary(item, useTaskPreviewFields(item.entityType === "task"));
  const place = item.source.kind === "record" ? item.title : item.source.name;
  const action = summary.place ? summary.action.replace(/ in$/, "") : summary.action;
  const label = [summary.people, summary.action, summary.place && place, summary.suffix]
    .filter(Boolean)
    .join(" ");
  const actorClass = cn("text-left font-medium text-foreground", !item.read && "font-semibold");
  return (
    <>
      <p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
        <Pressable
          asChild={!!item.link}
          focus="stretched"
          data-inbox-row
          aria-label={`${label}${item.read ? "" : ", unread"}`}
          onClick={onOpen}
          onKeyDown={(event) => {
            const modified = event.metaKey || event.ctrlKey || event.altKey;
            if (pending || modified || (event.key !== "r" && event.key !== "u")) return;
            event.preventDefault();
            onRead(event.key === "r");
          }}
        >
          {item.link ? (
            <Link {...item.link} className={actorClass}>
              {summary.people}
            </Link>
          ) : (
            <span className={cn("block rounded-sm", actorClass)}>{summary.people}</span>
          )}
        </Pressable>{" "}
        {action}
        {summary.suffix && <> {summary.suffix}</>}
      </p>
      <UpdateMetadata item={item} place={summary.place ? place : undefined} />
    </>
  );
}

function UpdateMetadata({ item, place }: { item: Notification; place?: string }) {
  const PlaceIcon = item.entityType ? entityKinds[item.entityType].icon : undefined;
  const unread = item.unreadCount ?? (item.read ? 0 : 1);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {place !== undefined && (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1 font-medium text-foreground">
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
      )}
      {unread > 0 && (
        <span className="inline-flex shrink-0 items-center gap-1">
          <CountBadge aria-label={`${unread} new ${unread === 1 ? "update" : "updates"}`}>
            {unread}
          </CountBadge>
          <span>unread</span>
        </span>
      )}
      <Timestamp value={item.createdAt} format="relative" />
    </div>
  );
}

export function InboxUpdateRow(props: UpdateRowProps) {
  const { item, kinds, onOpen, onRead, pending } = props;
  const [expanded, setExpanded] = useState(false);
  const count = item.count ?? 1;
  const toggle = item.read
    ? { label: "Mark as unread", icon: Mail }
    : { label: "Mark as read", icon: Check };
  return (
    <li className="min-w-0">
      <SwipeUpdate onRead={(read) => !pending && read !== item.read && onRead(read)}>
        <Item data-unread={!item.read || undefined} wrap="never" alignment="start">
          <ItemMedia>
            <span
              aria-hidden="true"
              className={cn("size-1.5 rounded-full bg-primary", item.read && "invisible")}
            />
            <ActorAvatar actor={notificationActor(item)} size="md" />
          </ItemMedia>
          <ItemContent>
            <UpdateSummary {...props} />
            <AccessLevel level={item.accessLevel} />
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
                    <NotificationGroupEvents groupKey={item.id} kinds={kinds} onOpen={onOpen} />
                  </CollapsibleContent>
                </div>
              </Collapsible>
            )}
          </ItemContent>
          <div className="relative z-10 shrink-0">
            <ItemActions>
              <RowActions label="Update actions">
                <RowAction
                  label={toggle.label}
                  disabled={pending}
                  onClick={() => onRead(!item.read)}
                >
                  <toggle.icon aria-hidden="true" />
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
  const reset = () => {
    start.current = null;
    setOffset(0);
  };
  const style: CSSProperties & { "--swipe-offset": string } = { "--swipe-offset": `${offset}px` };
  return (
    <div
      className="relative min-w-0 touch-pan-y overflow-hidden rounded-lg"
      onPointerDown={(e) => {
        suppressClick.current = false;
        if (e.pointerType !== "touch" || e.isPrimary === false) return;
        start.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        const origin = start.current;
        if (!origin) return;
        const dx = e.clientX - origin.x;
        const dy = e.clientY - origin.y;
        if (origin.horizontal === undefined && Math.max(Math.abs(dx), Math.abs(dy)) > 12) {
          origin.horizontal = Math.abs(dx) > Math.abs(dy) * 1.5;
          if (origin.horizontal) e.currentTarget.setPointerCapture(e.pointerId);
        }
        if (origin.horizontal) setOffset(Math.max(-120, Math.min(120, dx)));
      }}
      onPointerUp={(e) => {
        const origin = start.current;
        const dx = origin ? e.clientX - origin.x : 0;
        suppressClick.current = origin?.horizontal === true;
        if (origin?.horizontal && Math.abs(dx) >= 80) onRead(dx > 0);
        reset();
      }}
      onPointerCancel={reset}
      onClickCapture={(e) => {
        if (!suppressClick.current || e.detail === 0) return;
        e.preventDefault();
        e.stopPropagation();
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
      <div className="group/row relative translate-x-(--swipe-offset) bg-surface" style={style}>
        {children}
      </div>
    </div>
  );
}

function NotificationGroupEvents({
  groupKey,
  kinds,
  onOpen,
}: {
  groupKey: NotificationGroupKey;
  kinds?: string;
  onOpen: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const options = notificationGroupEventsOptions(organizationId, groupKey, kinds);
  const events = useInfiniteQuery(options);
  useFirstPageOnLeave(options.queryKey);
  const apps = useOrganizationApps();
  const items = (events.data?.pages ?? []).flatMap((page) =>
    page.items.filter((item) => showsNotification(item, apps.enabled)),
  );
  const display = useTaskPreviewFields(items.some((item) => item.entityType === "task"));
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
            <ErrorState
              variant="compact"
              title="Couldn’t load events"
              onRetry={() =>
                void (events.isFetchNextPageError ? events.fetchNextPage() : events.refetch())
              }
            />
          )
        }
        empty={<ContentNotice title="No events available" />}
      >
        {(rows) => (
          <>
            <ul aria-label="Group events" className="flex flex-col gap-px">
              {rows.map((raw) => {
                const item = notificationPresentation(organizationId, raw);
                const summary = updateSummary(item, display);
                const text = [summary.action, item.title, summary.suffix].filter(Boolean).join(" ");
                let preview = item.excerpt || item.title;
                if (item.kind === "reaction") preview = summary.action;
                else if (isAccessNotification(item.kind)) preview = text;
                return (
                  <li key={item.id}>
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
                            {preview}
                          </Link>
                        ) : (
                          <p className="text-sm leading-relaxed wrap-anywhere">{text}</p>
                        )}
                        <AccessLevel level={item.accessLevel} />
                      </ItemContent>
                    </Item>
                  </li>
                );
              })}
            </ul>
            <InboxLoadMore
              hasMore={events.hasNextPage}
              loading={events.isFetchingNextPage}
              disabled={events.isFetching}
              label="Show older events"
              align="start"
              onMore={() => !events.isFetching && void events.fetchNextPage()}
            />
          </>
        )}
      </ListBody>
    </div>
  );
}
