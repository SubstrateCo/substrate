import { enterTiming } from "@substrate/contracts/motion";

import { useMemo, type ReactNode } from "react";
import { View } from "react-native";

import { MessageAvatar } from "./message-row";
import { easeOut, useReduceMotion } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/count-badge";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { messageTime } from "@/features/messaging/format";
import type { Message } from "@/features/messaging/types";
import { ChevronDown, ChevronUp } from "lucide-react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";

/**
 * A row standing in for adjacent folded messages, such as deleted messages or settled threads.
 * Closed, the authors' avatars stack in the avatar column; opening fades them away and the rows
 * rise into place below the title, as on the web.
 */
export function MessageRun({
  title,
  description,
  authors,
  createdAt,
  unread = 0,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  description: string;
  authors: readonly Message[];
  /** When the run's first message was sent. */
  createdAt: string | Date;
  /** New thread replies inside the run, so folding never hides them. */
  unread?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const reduceMotion = useReduceMotion();
  const motion = useMemo(
    () => ({
      avatars: FadeIn.duration(enterTiming.fadeMs).easing(easeOut).reduceMotion(reduceMotion),
      avatarsOut: FadeOut.duration(enterTiming.fadeMs).easing(easeOut).reduceMotion(reduceMotion),
      rows: FadeInDown.duration(enterTiming.riseMs)
        .easing(easeOut)
        .withInitialValues({ opacity: 0, transform: [{ translateY: enterTiming.risePx }] })
        .reduceMotion(reduceMotion),
    }),
    [reduceMotion],
  );
  const shown = authors.slice(0, 3);
  return (
    <View>
      <View accessibilityLabel={title} className="flex-row gap-3 px-4 pb-0.5 pt-2">
        <View className="w-8">
          {open ? null : (
            <Animated.View entering={motion.avatars} exiting={motion.avatarsOut}>
              <View className="flex-row">
                {shown.map((author, index) => (
                  <View
                    key={author.id}
                    className={index ? "-ml-5 rounded-full border-2 border-surface" : undefined}
                  >
                    <MessageAvatar message={author} />
                  </View>
                ))}
              </View>
            </Animated.View>
          )}
        </View>
        <View className="min-w-0 flex-1">
          <View className="flex-row flex-wrap items-baseline gap-x-2">
            <Text className="text-[15px] font-semibold">{title}</Text>
            <Text className="text-xs text-muted-foreground">{messageTime(createdAt)}</Text>
          </View>
          <View className="min-w-0 flex-row items-center gap-2">
            <Text className="shrink text-sm italic text-muted-foreground" numberOfLines={1}>
              {description}
            </Text>
            {unread > 0 ? (
              <CountBadge
                label={`${unread} new`}
                accessibilityLabel={`${unread} new ${unread === 1 ? "reply" : "replies"}`}
              />
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-9 gap-1 px-2"
              accessibilityLabel={`${open ? "Hide" : "Show"} ${title}`}
              accessibilityState={{ expanded: open }}
              onPress={() => {
                haptic("selection");
                onOpenChange(!open);
              }}
            >
              <Text className="text-xs text-muted-foreground">{open ? "Hide" : "Show"}</Text>
              <Icon
                as={open ? ChevronUp : ChevronDown}
                className="size-3.5 text-muted-foreground"
              />
            </Button>
          </View>
        </View>
      </View>
      {open ? <Animated.View entering={motion.rows}>{children}</Animated.View> : null}
    </View>
  );
}
