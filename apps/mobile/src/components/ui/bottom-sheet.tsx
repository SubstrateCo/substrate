import { surfaceTiming } from "@substrate/contracts/motion";

import * as React from "react";
import {
  BackHandler,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type FlatListProps,
} from "react-native";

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
  useBottomSheetInternal,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { Portal } from "@rn-primitives/portal";
import { NavigationContext } from "expo-router/react-navigation";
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

/** The height of the sheet's whole content (header, scroll, footer, inset), as last laid out. */
const SheetViewHeight = React.createContext<React.RefObject<number> | null>(null);

/**
 * A fitted sheet sizes to its content view. Gorhom's scrollables report their own scroll height as
 * the sheet's content height, which leaves out the header, the footer and the bottom inset, so the
 * last rows ended under the screen edge. After a scrollable reports, this puts the whole content
 * view's height back.
 */
function useKeepSheetHeight() {
  const { animatedLayoutState, enableDynamicSizing } = useBottomSheetInternal();
  const viewHeight = React.useContext(SheetViewHeight);
  return () => {
    const height = viewHeight?.current;
    if (!enableDynamicSizing || !height) return;
    animatedLayoutState.modify((state) => {
      "worklet";
      state.contentHeight = height;
      return state;
    });
  };
}

/** Scrolling content inside a sheet. Dragging down at the top of the scroll drags the sheet. */
function BottomSheetScrollView({
  onContentSizeChange,
  ...props
}: Omit<React.ComponentProps<typeof GorhomScrollView>, "onContentSizeChange"> & {
  onContentSizeChange?: (width: number, height: number) => void;
}) {
  const keepHeight = useKeepSheetHeight();
  return (
    <GorhomScrollView
      {...props}
      onContentSizeChange={(width: number, height: number) => {
        onContentSizeChange?.(width, height);
        keepHeight();
      }}
    />
  );
}

function BottomSheetFlatList<T>({
  onContentSizeChange,
  ...props
}: Omit<FlatListProps<T>, "style" | "contentContainerStyle"> & {
  className?: string;
  contentContainerClassName?: string;
}) {
  const keepHeight = useKeepSheetHeight();
  return (
    <GorhomFlatList<T>
      {...props}
      onContentSizeChange={(width: number, height: number) => {
        onContentSizeChange?.(width, height);
        keepHeight();
      }}
    />
  );
}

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

/** The bottom space a sheet keeps clear of the gesture bar: 0 while the keyboard is open. */
const SheetBottomInset = React.createContext(0);

/**
 * The bottom inset the enclosing sheet adds under its content. A footer pulls itself down by it and
 * pads by it instead, so its ground reaches the screen edge while its buttons stay clear.
 */
function useSheetBottomInset() {
  return React.useContext(SheetBottomInset);
}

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
  const dismiss = dismissible ? () => close() : (onDismissAttempt ?? (() => undefined));
  const latest = React.useRef({ close, dismiss });
  React.useLayoutEffect(() => {
    latest.current = { close, dismiss };
  });

  // The sheet renders in a root portal, so it would outlive its screen's focus. Leaving the screen
  // (a push, a tab switch, a deep link) closes it.
  const navigation = React.useContext(NavigationContext);
  React.useEffect(
    () => navigation?.addListener("blur", () => latest.current.close()),
    [navigation],
  );
  // Android Back acts on the top sheet only: the sheet registered last hears it first, and it
  // consumes the press so the screen under it stays.
  React.useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current.dismiss();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const maxHeight = Math.max(
    0,
    Math.min(height * MAX_SHEET_RATIO, height - insets.top - keyboard - metrics.spacing.unit * 2),
  );
  const fitContent = !snapPoints;
  const bottomInset = keyboard ? 0 : insets.bottom;
  const viewHeight = React.useRef(0);

  return (
    <Portal name={name}>
      <FullWindowOverlay>
        <GestureHandlerRootView style={StyleSheet.absoluteFill}>
          <BackdropPress.Provider value={dismiss}>
            <GorhomBottomSheet
              ref={sheet}
              index={0}
              snapPoints={snapPoints}
              enableDynamicSizing={fitContent}
              // No `topInset`: on Android edge to edge it shifts gorhom's container down by the
              // status bar, which pushed the sheet's last rows under the screen edge. The height
              // cap above already keeps every sheet clear of the top inset.
              maxDynamicContentSize={maxHeight}
              // On Android, gorhom follows the keyboard through Reanimated, which does not see it
              // under the keyboard-controller provider, so the sheet stayed behind the keyboard.
              // There it sits on the keyboard's top edge instead. iOS keeps gorhom's own tracking.
              bottomInset={Platform.OS === "android" ? keyboard : 0}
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
                onLayout={(event) => {
                  viewHeight.current = event.nativeEvent.layout.height;
                }}
                style={{
                  maxHeight: fitContent ? maxHeight : undefined,
                  flex: fitContent ? undefined : 1,
                  paddingBottom: bottomInset,
                }}
              >
                <SheetViewHeight.Provider value={viewHeight}>
                  <SheetBottomInset.Provider value={bottomInset}>
                    {children}
                  </SheetBottomInset.Provider>
                </SheetViewHeight.Provider>
              </BottomSheetView>
            </GorhomBottomSheet>
          </BackdropPress.Provider>
        </GestureHandlerRootView>
      </FullWindowOverlay>
    </Portal>
  );
}

function BottomSheetHeader({ className, ...props }: React.ComponentProps<typeof View>) {
  return <View className={cn("gap-1.5 px-4 pb-3 pt-1", className)} {...props} />;
}

function BottomSheetTitle({ className, ...props }: React.ComponentProps<typeof Text>) {
  return (
    <Text
      role="heading"
      aria-level={2}
      className={cn("text-base font-medium text-foreground", className)}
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
  useSheetBottomInset,
};
export type { BottomSheetHandle, BottomSheetProps };
