import { notificationActor, updateSummary } from "@substrate/contracts/notifications/inbox";

import { useEffect, useState } from "react";
import { View } from "react-native";

import { ActorAvatar } from "./actor-avatar";
import { GroupEvents } from "./group-events";
import { SwipeableRow } from "@/components/gestures/swipeable-row";
import { ConversationKindIcon } from "@/components/messaging/shared/conversation-icon";
import { timing, useArrivedLive, useReduceMotion } from "@/components/motion";
import { AnimatedView } from "@/components/motion/animated-view";
import { MotionRow } from "@/components/motion/list-motion";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { CountBadge } from "@/components/ui/count-badge";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { updateLink, type InboxLink } from "@/features/inbox/links";
import type { NotificationEvent, NotificationGroup } from "@/features/inbox/requests";
import { shortAgo } from "@/features/inbox/time";
import { recordIcons } from "@/features/messaging/references/record-icons";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import { Check, ChevronRight, Mail } from "lucide-react-native";
import { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

function PlaceIcon({ item }: { item: NotificationGroup }) {
  if (item.entityType)
    return <Icon as={recordIcons[item.entityType]} className="size-3.5 text-foreground" />;
  return (
    <ConversationKindIcon
      conversation={{ kind: item.source.kind, private: !!item.source.private, subject: null }}
      className="size-3.5 text-foreground"
    />
  );
}

/**
 * One update: who did what and where, with its excerpt. Tapping opens its source and reads it.
 * Swipe right reads it and swipe left marks it unread, as on the web; the check or mail button
 * does the same, with Undo.
 */
export function UpdateRow({
  item,
  scope,
  pending,
  onOpen,
  onRead,
}: {
  item: NotificationGroup;
  scope: QueryScope;
  pending: boolean;
  onOpen: (link: InboxLink) => void;
  onRead: (read: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const arrived = useArrivedLive(item.createdAt);
  const read = item.unreadCount === 0;
  const summary = updateSummary(item);
  const place = item.source.kind === "record" ? item.title : item.source.name;
  const unread = item.unreadCount;
  const count = item.count;
  const ago = shortAgo(item.createdAt);
  const label = [summary.people, summary.action, summary.place && place].filter(Boolean).join(" ");
  const toggle = () => {
    if (!pending) onRead(read === false);
  };
  return (
    <MotionRow enter={arrived ? "rise" : false}>
      <SwipeableRow
        swipeRight={
          read
            ? undefined
            : { label: "Read", icon: Check, onCommit: () => !pending && onRead(true) }
        }
        swipeLeft={
          read
            ? { label: "Unread", icon: Mail, onCommit: () => !pending && onRead(false) }
            : undefined
        }
      >
        <View className="flex-row items-start gap-2.5 px-3 py-2.5">
          <Pressable
            role="link"
            pressScale={false}
            accessibilityLabel={`${label}${read ? "" : ", unread"}, ${ago}`}
            onPress={() => onOpen(updateLink(item))}
            className="min-w-0 flex-1 flex-row items-start gap-2.5 rounded-lg active:bg-row-hover"
          >
            <View className="flex-row items-center gap-2 self-start pt-0.5">
              <View className={cn("size-1.5 rounded-full bg-primary", read && "opacity-0")} />
              <ActorAvatar actor={notificationActor(item)} size="md" />
            </View>
            <View className="min-w-0 flex-1 gap-1.5">
              <Text className="text-sm text-muted-foreground" numberOfLines={2}>
                <Text
                  className={cn("text-sm font-medium text-foreground", !read && "font-semibold")}
                >
                  {summary.people}
                </Text>{" "}
                {summary.action}
                {summary.place ? (
                  <>
                    {" "}
                    <PlaceIcon item={item} />{" "}
                    <Text className="text-sm font-medium text-foreground">{place}</Text>
                  </>
                ) : null}
                {unread > 1 ? (
                  <>
                    {" "}
                    <CountBadge
                      label={String(unread)}
                      accessibilityLabel={`${unread} new updates`}
                      className="translate-y-0.5"
                    />
                  </>
                ) : null}
                <Text className="text-xs text-muted-foreground">{` · ${ago}`}</Text>
              </Text>
              {item.excerpt ? (
                <Text
                  numberOfLines={2}
                  className={cn(
                    "self-start rounded-md bg-inset px-2.5 py-1.5 text-sm leading-relaxed",
                    read && "text-muted-foreground",
                  )}
                >
                  {item.excerpt}
                </Text>
              ) : null}
            </View>
          </Pressable>
          <Button
            variant="ghost"
            size="icon"
            className="size-11"
            disabled={pending}
            accessibilityLabel={read ? "Mark as unread" : "Mark as read"}
            onPress={toggle}
          >
            <Icon as={read ? Mail : Check} className="size-4 text-foreground" />
          </Button>
        </View>
      </SwipeableRow>
      {count > 1 ? (
        <Collapsible open={expanded} onOpenChange={setExpanded} className="pl-[62px] pr-3">
          <CollapsibleTrigger className="min-h-9 flex-row items-center gap-1.5 self-start rounded-md active:bg-row-hover">
            <ChevronIcon open={expanded} />
            <Text className="text-xs text-muted-foreground">
              {expanded ? "Hide updates" : `Show all ${count} updates`}
            </Text>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <GroupEvents
              scope={scope}
              groupKey={item.groupKey}
              onOpen={(event: NotificationEvent) => onOpen(updateLink(event))}
            />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </MotionRow>
  );
}

/** The disclosure chevron turns a quarter over 150ms, as on the web. */
function ChevronIcon({ open }: { open: boolean }) {
  const reduceMotion = useReduceMotion();
  const turn = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    turn.set(withTiming(open ? 1 : 0, timing(150, reduceMotion)));
  }, [open, turn, reduceMotion]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 90}deg` }] }));
  return (
    <AnimatedView style={style}>
      <Icon as={ChevronRight} className="size-3.5 text-muted-foreground" />
    </AnimatedView>
  );
}
