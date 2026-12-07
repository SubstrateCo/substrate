import { surfaceTiming } from "@substrate/contracts/motion";

import * as React from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";

import { easeDrawer, timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/provider";
import GorhomBottomSheet, {
  BottomSheetBackdrop,
  BottomSheetFlatList as GorhomFlatList,
  BottomSheetScrollView as GorhomScrollView,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { Portal } from "@rn-primitives/portal";
import { cssInterop, remapProps } from "nativewind";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay as RNFullWindowOverlay } from "react-native-screens";

cssInterop(GorhomScrollView, {
  className: "style",
  contentContainerClassName: "contentContainerStyle",
});
remapProps(GorhomFlatList, {
  className: "style",
  contentContainerClassName: "contentContainerStyle",
});

/** Scrolling content inside a sheet. Dragging down at the top of the scroll drags the sheet. */
const BottomSheetScrollView = GorhomScrollView;
const BottomSheetFlatList = GorhomFlatList;

const FullWindowOverlay = Platform.OS === "ios" ? RNFullWindowOverlay : React.Fragment;

/** Like the web sheets, a sheet never covers more than 88% of the screen. */
const MAX_SHEET_RATIO = 0.88;

type BottomSheetHandle = {
  /** Slides the sheet away over 150ms, then calls `onClose` and `afterClose`. */
  close: (afterClose?: () => void) => void;
};

type BottomSheetProps = {
  ref?: React.Ref<BottomSheetHandle>;
  /** Runs once the sheet has closed, by gesture, backdrop, or `close()`. Unmount the sheet here. */
  onClose: () => void;
  /** Whether a downward drag or a backdrop tap closes the sheet. Defaults to true. */
  dismissible?: boolean;
  /** Runs when the person taps the backdrop of a sheet that is not dismissible. */
  onDismissAttempt?: () => void;
  /** Fixed detents such as `["50%", "88%"]`. By default the sheet fits its content. */
  snapPoints?: (string | number)[];
  testID?: string;
  children: React.ReactNode;
};

const BackdropPress = React.createContext<() => void>(() => undefined);

function SheetBackdrop(props: BottomSheetBackdropProps) {
  const onPress = React.useContext(BackdropPress);
  const { colors } = useTheme();
  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      opacity={1}
      pressBehavior={0}
      onPress={onPress}
      accessibilityLabel="Close sheet"
      style={[props.style, { backgroundColor: colors.overlay }]}
    />
  );
}

/**
 * A bottom sheet that slides up on mount with the web sheet timing (200ms `ease-drawer`, 150ms out),
 * follows the finger when dragged, fades its backdrop with its position, rises with the keyboard,
 * and keeps clear of the safe area. Mount it to open it; unmount it in `onClose`.
 */
function BottomSheet({
  ref,
  onClose,
  dismissible = true,
  onDismissAttempt,
  snapPoints,
  testID,
  children,
}: BottomSheetProps) {
  const sheet = React.useRef<GorhomBottomSheet>(null);
  const afterClose = React.useRef<(() => void) | undefined>(undefined);
  const name = React.useId();
  const { colors, metrics } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const reduceMotion = useReduceMotion();
  const open = timing(surfaceTiming.sheet.openMs, reduceMotion, easeDrawer);
  const shut = timing(surfaceTiming.sheet.closeMs, reduceMotion, easeDrawer);

  const close = (after?: () => void) => {
    afterClose.current = after;
    sheet.current?.close(shut);
  };
  React.useImperativeHandle(ref, () => ({ close }));

  const maxHeight = Math.max(
    0,
    Math.min(height * MAX_SHEET_RATIO, height - insets.top - keyboard - metrics.spacing.unit * 2),
  );
  const fitContent = !snapPoints;

  return (
    <Portal name={name}>
      <FullWindowOverlay>
        <GestureHandlerRootView style={StyleSheet.absoluteFill}>
          <BackdropPress.Provider
            value={dismissible ? () => close() : (onDismissAttempt ?? (() => undefined))}
          >
            <GorhomBottomSheet
              ref={sheet}
              index={0}
              snapPoints={snapPoints}
              enableDynamicSizing={fitContent}
              maxDynamicContentSize={maxHeight}
              topInset={insets.top}
              enablePanDownToClose={dismissible}
              animationConfigs={open}
              overrideReduceMotion={reduceMotion}
              keyboardBehavior="interactive"
              keyboardBlurBehavior="restore"
              android_keyboardInputMode="adjustResize"
              backdropComponent={SheetBackdrop}
              backgroundStyle={{
                backgroundColor: colors.surface,
                borderRadius: metrics.radius.xl,
              }}
              handleIndicatorStyle={{ backgroundColor: colors["control-border"] }}
              onClose={() => {
                const after = afterClose.current;
                afterClose.current = undefined;
                onClose();
                after?.();
              }}
            >
              <BottomSheetView
                testID={testID}
                accessibilityViewIsModal
                style={{
                  maxHeight: fitContent ? maxHeight : undefined,
                  flex: fitContent ? undefined : 1,
                  paddingBottom: keyboard ? 0 : insets.bottom,
                }}
              >
                {children}
              </BottomSheetView>
            </GorhomBottomSheet>
          </BackdropPress.Provider>
        </GestureHandlerRootView>
      </FullWindowOverlay>
    </Portal>
  );
}

function BottomSheetHeader({ className, ...props }: React.ComponentProps<typeof View>) {
  return <View className={cn("gap-1.5 px-5 pb-3 pt-1", className)} {...props} />;
}

function BottomSheetTitle({ className, ...props }: React.ComponentProps<typeof Text>) {
  return (
    <Text
      role="heading"
      aria-level={2}
      className={cn("text-foreground text-base font-semibold", className)}
      {...props}
    />
  );
}

function BottomSheetDescription({ className, ...props }: React.ComponentProps<typeof Text>) {
  return <Text className={cn("text-muted-foreground text-sm", className)} {...props} />;
}

export {
  BottomSheet,
  BottomSheetDescription,
  BottomSheetFlatList,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
};
export type { BottomSheetHandle, BottomSheetProps };
