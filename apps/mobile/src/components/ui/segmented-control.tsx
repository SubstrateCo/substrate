import { surfaceTiming } from "@substrate/contracts/motion";

import { useEffect, useRef } from "react";
import { View, type LayoutRectangle } from "react-native";

import { AnimatedView } from "@/components/motion/animated-view";
import { timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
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
};

/**
 * One choice among a few views. `segmented` is the filled pill switcher of a toolbar;
 * `line` is the tab row under a header (Focus / Updates / Assigned, Messages / Work / Settings).
 * The selection indicator slides to the chosen option over 200ms.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onValueChange,
  accessibilityLabel,
  variant = "segmented",
  className,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onValueChange: (value: T) => void;
  accessibilityLabel: string;
  variant?: "segmented" | "line";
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

  const indicator = useAnimatedStyle(() => ({
    left: left.get(),
    width: width.get(),
    opacity: width.get() ? 1 : 0,
  }));

  const line = variant === "line";
  return (
    <View
      role="tablist"
      accessibilityLabel={accessibilityLabel}
      className={cn(
        "flex-row",
        line ? "gap-4 border-b border-border px-4" : "rounded-lg bg-muted p-0.5",
        className,
      )}
    >
      <AnimatedView
        pointerEvents="none"
        className={cn(
          "absolute",
          line
            ? "bottom-0 h-0.5 rounded-full bg-foreground"
            : "bottom-0.5 top-0.5 rounded-md bg-background shadow-sm",
        )}
        style={indicator}
      />
      {options.map((option, index) => {
        const active = index === selected;
        return (
          <Pressable
            key={option.value}
            role="tab"
            pressScale={false}
            accessibilityState={{ selected: active }}
            accessibilityLabel={option.count ? `${option.label}, ${option.count}` : option.label}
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
              "min-h-11 flex-row items-center justify-center gap-1.5",
              line ? "px-0.5" : "flex-1 rounded-md px-3",
            )}
          >
            {option.icon ? (
              <Icon
                as={option.icon}
                className={cn("size-4", active ? "text-foreground" : "text-muted-foreground")}
              />
            ) : null}
            <Text
              className={cn(
                "text-sm font-medium",
                active ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {option.label}
            </Text>
            {option.count ? (
              <Text className="text-xs text-muted-foreground">{option.count}</Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
