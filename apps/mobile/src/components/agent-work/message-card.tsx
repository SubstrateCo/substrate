import type { ReactNode } from "react";
import { View } from "react-native";

import { useArrivedLive, useEnterMotion } from "@/components/motion";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react-native";
import Animated from "react-native-reanimated";

/** History: a card without a creation time never animates in. */
const epoch = new Date(0);

/**
 * A card in the timeline under a message, as the web `MessageCard`: a header with icon, title and
 * meta, then its body. `attention` marks it with the warning border and header fill. A card that
 * arrives while the person watches fades in; history renders still.
 */
export function MessageCard({
  icon,
  title,
  meta,
  tone = "default",
  createdAt,
  children,
}: {
  icon: LucideIcon;
  title: string;
  meta?: ReactNode;
  tone?: "default" | "attention";
  /** When the card's subject arrived, for the live entrance. */
  createdAt?: string;
  children?: ReactNode;
}) {
  const arriving = useArrivedLive(createdAt ?? epoch);
  const entering = useEnterMotion("fade");
  const attention = tone === "attention";
  return (
    <Animated.View entering={createdAt && arriving ? entering : undefined}>
      <View
        accessibilityLabel={title}
        className={cn(
          "mt-2.5 w-full overflow-hidden rounded-lg border bg-card",
          attention ? "border-warning/50" : "border-border",
        )}
      >
        <View
          className={cn(
            "min-h-10 flex-row items-center gap-2.5 py-1.5 pl-3 pr-1.5",
            attention && "bg-warning/10",
          )}
        >
          <Icon
            as={icon}
            className={cn("size-4", attention ? "text-warning" : "text-muted-foreground")}
          />
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-sm font-semibold" accessibilityRole="header">
              {title}
            </Text>
            {meta ? <View>{meta}</View> : null}
          </View>
        </View>
        {children ? (
          <View
            className={cn(
              "gap-2.5 border-t p-3",
              attention ? "border-warning/50" : "border-border",
            )}
          >
            {children}
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

/** A notice in a section or sheet: an icon beside a title, description and action. */
export function CompactNotice({
  icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <View accessibilityRole="summary" className="flex-row items-start gap-3">
      <View className="size-8 items-center justify-center rounded-md bg-muted">
        <Icon as={icon} className="size-4 text-muted-foreground" />
      </View>
      <View className="min-w-0 flex-1 gap-3">
        <View className="gap-1">
          <Text className="text-sm font-medium" accessibilityRole="header">
            {title}
          </Text>
          {description ? (
            <Text className="text-sm text-muted-foreground">{description}</Text>
          ) : null}
        </View>
        {action ? <View className="items-start">{action}</View> : null}
      </View>
    </View>
  );
}
