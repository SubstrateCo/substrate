import { Link } from "@tanstack/react-router";

import { useState } from "react";

import type { Notification } from "../notification-item";
import { notificationActor } from "./notification-actor";
import { NotificationGroupEvents } from "./notification-group-events";
import { SwipeUpdate } from "./swipe-update";
import { updateSummary } from "./update-summary";
import { entityKinds } from "@/components/context/entity-kinds";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { emphasisVariants } from "@/components/layout/emphasis";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { cn } from "cn";
import { Check, ChevronRight, Mail } from "lucide-react";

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
  const label = [summary.people, summary.action, summary.place && place].filter(Boolean).join(" ");
  return (
    <li className="min-w-0">
      <SwipeUpdate
        onRead={(read) => {
          if (!pending && read !== item.read) onRead(read);
        }}
      >
        <Item
          data-unread={!item.read || undefined}
          // oxlint-disable-next-line shadcn/no-restyle -- The row link stretches over the whole update.
          className="group/row relative flex-nowrap items-start"
        >
          <ItemMedia>
            <span
              aria-hidden="true"
              className={cn("size-1.5 rounded-full bg-primary", item.read && "invisible")}
            />
            <ActorAvatar actor={actor} size="md" />
          </ItemMedia>
          <ItemContent className="min-w-0">
            {/* Inline text, so narrow screens wrap the sentence instead of cutting the name. */}
            <p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
              {/* Stretch the link over the row, so expand and read controls stay separate buttons. */}
              <Link
                {...item.link}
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
                className={cn(
                  "font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50",
                  !item.read && emphasisVariants({ reason: "unread" }),
                )}
              >
                {summary.people}
              </Link>{" "}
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
              <span className="text-xs sm:hidden">
                {" · "}
                <Timestamp value={item.createdAt} format="relative" />
              </span>
            </p>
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
              <Collapsible
                open={expanded}
                onOpenChange={setExpanded}
                className="group/events relative z-10 min-w-0"
              >
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="disclosure" size="xs" className="-ml-2">
                    <ChevronRight
                      aria-hidden="true"
                      className="transition-transform duration-150 ease-out group-data-[state=open]/events:rotate-90 motion-reduce:transition-none"
                    />
                    {expanded ? "Hide updates" : `Show all ${count} updates`}
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <NotificationGroupEvents groupKey={item.id} onOpen={onOpen} />
                </CollapsibleContent>
              </Collapsible>
            )}
          </ItemContent>
          <ItemActions className="relative z-10 shrink-0">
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
        </Item>
      </SwipeUpdate>
    </li>
  );
}
