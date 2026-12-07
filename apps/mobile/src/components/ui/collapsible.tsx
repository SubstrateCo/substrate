import { metrics } from "@substrate/design-tokens";

import * as React from "react";
import { View, type LayoutChangeEvent, type ViewProps } from "react-native";

import { timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { Pressable, type PressableProps } from "@/components/ui/pressable";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

type CollapsibleState = { open: boolean; setOpen: (open: boolean) => void };

const CollapsibleContext = React.createContext<CollapsibleState | null>(null);

function useCollapsible() {
  const context = React.useContext(CollapsibleContext);
  if (!context) throw new Error("Collapsible parts must render inside <Collapsible>.");
  return context;
}

/** Shows and hides a region. Controlled with `open` and `onOpenChange`, or uncontrolled. */
function Collapsible({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  ...props
}: ViewProps & {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  const open = controlled ?? uncontrolled;
  const value = React.useMemo(
    () => ({
      open,
      setOpen: (next: boolean) => {
        setUncontrolled(next);
        onOpenChange?.(next);
      },
    }),
    [open, onOpenChange],
  );
  return (
    <CollapsibleContext.Provider value={value}>
      <View {...props} />
    </CollapsibleContext.Provider>
  );
}

function CollapsibleTrigger({ onPress, ...props }: PressableProps) {
  const { open, setOpen } = useCollapsible();
  return (
    <Pressable
      role="button"
      pressScale={false}
      accessibilityState={{ expanded: open }}
      aria-expanded={open}
      onPress={(event) => {
        setOpen(!open);
        onPress?.(event);
      }}
      {...props}
    />
  );
}

/** Opens over 180ms and closes over 150ms on `ease-out`; instant under reduced motion. */
function CollapsibleContent({ children, ...props }: ViewProps) {
  const { open } = useCollapsible();
  const reduceMotion = useReduceMotion();
  const progress = useSharedValue(open ? 1 : 0);
  const height = useSharedValue(0);
  React.useEffect(() => {
    const duration = open
      ? metrics.motion.duration["collapsible-down"]
      : metrics.motion.duration["collapsible-up"];
    progress.set(withTiming(open ? 1 : 0, timing(duration, reduceMotion)));
  }, [open, progress, reduceMotion]);
  const frame = useAnimatedStyle(() => ({
    height: height.get() * progress.get(),
    opacity: progress.get() === 0 ? 0 : 1,
  }));
  function onLayout(event: LayoutChangeEvent) {
    height.set(event.nativeEvent.layout.height);
  }
  return (
    <Animated.View
      style={[{ overflow: "hidden" }, frame]}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      pointerEvents={open ? "auto" : "none"}
    >
      <View
        {...props}
        onLayout={onLayout}
        style={[{ position: "absolute", left: 0, right: 0 }, props.style]}
      >
        {children}
      </View>
    </Animated.View>
  );
}

export { Collapsible, CollapsibleContent, CollapsibleTrigger };
