import { surfaceTiming } from "@substrate/contracts/motion";

import { useEffect, useRef } from "react";
import { View, type LayoutRectangle } from "react-native";

import { AnimatedView } from "@/components/motion/animated-view";
import { timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { touchSlop } from "@/components/ui/button-variants";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react-native";
import { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  icon?: LucideIcon;
  /** A count shown after the label, such as unread items. */
  count?: number;
  /** A small primary dot after the label, such as "something unread"; `dot` names it. */
  dot?: string;
};

/**
 * One choice among a few views. `segmented` is the web `SegmentedControl` (a `segmented` toggle
 * group at `sm`: 28dp options in a muted track); `line` is the web `TabsList variant="line"`, the
 * tab row under a header (Focus / Updates / Assigned, Messages / Work / Settings). The selection
 * indicator slides to the chosen option over 200ms.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onValueChange,
  accessibilityLabel,
  variant = "segmented",
  iconOnly = false,
  className,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onValueChange: (value: T) => void;
  accessibilityLabel: string;
  variant?: "segmented" | "line";
  /** As the web `iconOnly`: options show their icon, and the label is only spoken. */
  iconOnly?: boolean;
  className?: string;
}) {
  const reduceMotion = useReduceMotion();
  const layouts = useRef<(LayoutRectangle | undefined)[]>([]);
  const left = useSharedValue(0);
  const width = useSharedValue(0);
  const selected = options.findIndex((option) => option.value === value);

  useEffect(() => {
    const layout = layouts.current[selected];
    if (!layout) return;
    const config = timing(surfaceTiming.dialog.openMs, reduceMotion);
    left.set(withTiming(layout.x, config));
    width.set(withTiming(layout.width, config));
  }, [selected, reduceMotion, left, width]);

  const line = variant === "line";
  // Android drops layout classes and extra styles on this animated view, so its whole frame is
  // the animated style: a 2px line at the foot of the row, or a pill inset 2px in the track.
  const indicator = useAnimatedStyle(() => ({
    position: "absolute",
    ...(line ? { bottom: -1, height: 2 } : { top: 2, bottom: 2 }),
    left: left.get(),
    width: width.get(),
    opacity: width.get() ? 1 : 0,
  }));
  return (
    <View
      role="tablist"
      accessibilityLabel={accessibilityLabel}
      className={cn(
        "flex-row",
        line
          ? "h-8 items-center gap-1 border-b border-border px-4"
          : "gap-0.5 rounded-lg bg-muted p-0.5",
        className,
      )}
    >
      <AnimatedView pointerEvents="none" style={indicator}>
        <View
          className={cn(
            "flex-1",
            line ? "bg-foreground" : "rounded-md bg-background shadow-sm dark:bg-foreground/[0.12]",
          )}
        />
      </AnimatedView>
      {options.map((option, index) => {
        const active = index === selected;
        return (
          <Pressable
            key={option.value}
            role="tab"
            pressScale={false}
            hitSlop={touchSlop(line ? "default" : "sm")}
            accessibilityState={{ selected: active }}
            accessibilityLabel={[option.label, option.count || undefined, option.dot]
              .filter(Boolean)
              .join(", ")}
            onLayout={(event) => {
              const layout = event.nativeEvent.layout;
              layouts.current[index] = layout;
              if (index !== selected) return;
              left.set(layout.x);
              width.set(layout.width);
            }}
            onPress={() => {
              if (active) return;
              haptic("selection");
              onValueChange(option.value);
            }}
            className={cn(
              "flex-row items-center justify-center gap-1.5",
              line && "h-full px-1.5",
              !line && "h-7 min-w-7 rounded-md",
              !line && (iconOnly ? "px-1.5" : "flex-1 px-2.5"),
            )}
          >
            {option.icon ? (
              <Icon
                as={option.icon}
                className={cn(
                  line ? "size-4" : "size-3.5",
                  active ? "text-foreground" : inactiveText(line),
                )}
              />
            ) : null}
            {iconOnly && option.icon ? null : (
              <Text
                className={cn(
                  line ? "text-sm font-medium" : "text-xs font-medium",
                  active ? "text-foreground" : inactiveText(line),
                )}
              >
                {option.label}
              </Text>
            )}
            {option.count ? (
              <Text
                className={cn(
                  line ? "text-sm font-medium" : "text-xs font-medium",
                  active ? "text-foreground" : inactiveText(line),
                )}
              >
                {option.count}
              </Text>
            ) : null}
            {option.dot ? <View className="size-1.5 rounded-full bg-primary" /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Web tab triggers rest at 60% foreground (muted in dark); segmented options rest muted. */
function inactiveText(line: boolean) {
  return line ? "text-foreground/60 dark:text-muted-foreground" : "text-muted-foreground";
}
