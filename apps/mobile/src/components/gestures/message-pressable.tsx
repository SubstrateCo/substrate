import { longPressContract } from "@substrate/contracts/motion";

import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, Pressable } from "react-native";

import { haptic } from "@/components/ui/haptics";
import { cn } from "@/lib/utils";

/*
 * React Native's press handling already carries most of the web contract: it cancels the hold when
 * the finger moves more than 10pt, and a scroll view takes the touch that stops its momentum, so
 * that touch never starts a hold here. The press delay shows the highlight only after 120ms, and
 * the long-press delay counts from then, so the hold still fires 450ms after touch-down.
 */
const pressDelay = longPressContract.feedbackMs;
const longPressDelay = longPressContract.holdMs - longPressContract.feedbackMs;

export function MessagePressable({
  onLongPress,
  className,
  testID,
  children,
}: {
  onLongPress?: () => void;
  className?: string;
  testID?: string;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessible={false}
      onLongPress={
        onLongPress
          ? () => {
              haptic("longPress");
              onLongPress();
            }
          : undefined
      }
      unstable_pressDelay={onLongPress ? pressDelay : undefined}
      delayLongPress={longPressDelay}
      testID={testID}
      className={cn(
        "group/message",
        onLongPress && "active:bg-row-hover",
        Platform.select({ web: "hover:bg-row-hover" }),
        className,
      )}
    >
      {children}
    </Pressable>
  );
}

export function useScreenReaderEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => active && setEnabled(value));
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setEnabled);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}
