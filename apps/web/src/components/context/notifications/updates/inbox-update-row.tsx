import { updateSubject } from "../inbox-model";
import type { Notification } from "../notification-item";
import { notificationActor } from "./notification-actor";
import { SwipeUpdate } from "./swipe-update";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { cn } from "cn";
import { Check, Mail } from "lucide-react";

const labels = {
  assignment: "Assigned to you",
  mention: "Mentioned you",
  reply: "Thread reply",
  message: "Message",
};

export function InboxUpdateRow({
  item,
  selected,
  onSelect,
  onRead,
  pending,
}: {
  item: Notification;
  selected: boolean;
  onSelect: () => void;
  onRead: (read: boolean) => void;
  pending: boolean;
}) {
  const actor = notificationActor(item);
  const direct = item.source.kind === "dm" || item.source.kind === "agent_dm";
  const people = item.otherActorCount ? `${actor.name} +${item.otherActorCount}` : actor.name;
  let reason = direct ? "" : labels[item.kind];
  if ((item.unreadCount ?? 0) > 1) reason = `${item.unreadCount} new updates`;
  return (
    <li className="min-w-0">
      <SwipeUpdate
        onRead={(read) => {
          if (!pending && read !== item.read) onRead(read);
        }}
      >
        <Item
          size="xs"
          data-unread={!item.read || undefined}
          // oxlint-disable-next-line shadcn/no-restyle -- Selection belongs to the inbox row, independent of read state.
          className={cn("group/row relative flex-nowrap", selected && "bg-row-selected")}
        >
          <ItemMedia>
            <ActorAvatar actor={actor} size="xs" />
          </ItemMedia>
          <ItemContent className="min-w-0 overflow-hidden">
            <ItemTitle className="max-w-full min-w-0">
              <Pressable
                focus="stretched"
                data-inbox-row
                // oxlint-disable-next-line design/no-decorative-class -- Unread updates use the shared unread type weight.
                className={cn("min-w-0 truncate text-left", !item.read && "font-semibold")}
                aria-pressed={selected}
                aria-label={`${updateSubject(item)}${item.read ? "" : ", unread"}`}
                onClick={onSelect}
                onKeyDown={(event) => {
                  const modified = event.metaKey || event.ctrlKey || event.altKey;
                  if (pending || modified) return;
                  if (event.key === "r" || event.key === "u") {
                    event.preventDefault();
                    onRead(event.key === "r");
                  }
                }}
              >
                {updateSubject(item)}
              </Pressable>
            </ItemTitle>
            <ItemDescription>
              {people} · {direct ? "Direct message" : item.source.name}
              {reason && <> · {reason}</>}
            </ItemDescription>
          </ItemContent>
          <ItemActions className="relative z-10 shrink-0">
            <span className="text-xs text-muted-foreground">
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
