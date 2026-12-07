import type { ReactNode } from "react";
import { Platform, View, type ViewProps } from "react-native";

import { cssInterop } from "nativewind";
import {
  KeyboardAvoidingView as ControllerKeyboardAvoidingView,
  KeyboardGestureArea,
  KeyboardStickyView,
  type KeyboardAvoidingViewProps as ControllerKeyboardAvoidingViewProps,
} from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

cssInterop(ControllerKeyboardAvoidingView, { className: "style" });

/**
 * The behavior for React Native's own `KeyboardAvoidingView`. Expo 56 draws Android edge to edge,
 * so the window does not resize for the keyboard: iOS pads, Android shrinks the view. Prefer the
 * `KeyboardAvoidingView` below, which needs neither this nor a hand-measured offset.
 */
export const keyboardBehavior = Platform.OS === "ios" ? "padding" : "height";

export const shellHeaderHeight = 56;

type KeyboardAvoidingViewProps = ControllerKeyboardAvoidingViewProps & { className?: string };

/**
 * Pads its content by the keyboard height, frame by frame with the keyboard animation. It measures
 * its own position on screen, so headers, safe areas, and sheets above it need no offset.
 */
export function KeyboardAvoidingView({
  behavior = "padding",
  automaticOffset = true,
  ...props
}: KeyboardAvoidingViewProps) {
  return (
    <ControllerKeyboardAvoidingView
      behavior={behavior}
      automaticOffset={automaticOffset}
      {...props}
    />
  );
}

/**
 * Lets a drag on a scroll view pull the keyboard down with the finger: iOS through the scroll view
 * itself, Android 11+ through a gesture area around it. Spread `keyboardDismissProps` on the scroll
 * view and wrap it in `KeyboardDismissArea`.
 */
export const keyboardDismissProps = {
  keyboardDismissMode: Platform.OS === "ios" ? "interactive" : "on-drag",
  keyboardShouldPersistTaps: "handled",
} as const;

/**
 * For a scroll view inside `KeyboardDismissArea`. On Android the area moves the keyboard with the
 * finger, so the scroll view must not also close it on the first drag.
 */
export const interactiveDismissProps = {
  keyboardDismissMode: Platform.OS === "ios" ? "interactive" : "none",
  keyboardShouldPersistTaps: "handled",
} as const;

export function KeyboardDismissArea({
  textInputNativeID,
  className,
  children,
  ...props
}: ViewProps & { textInputNativeID?: string; className?: string; children: ReactNode }) {
  if (Platform.OS !== "android")
    return (
      <View className={className ?? "flex-1"} {...props}>
        {children}
      </View>
    );
  return (
    <KeyboardGestureArea
      interpolator="ios"
      textInputNativeID={textInputNativeID}
      style={{ flex: 1 }}
      {...props}
    >
      {children}
    </KeyboardGestureArea>
  );
}

/**
 * Keeps a composer on top of the keyboard as it moves. Closed, the composer clears the home
 * indicator; open, it sits flush on the keyboard.
 */
export function StickyComposer({
  className,
  children,
  ...props
}: ViewProps & { className?: string }) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }} {...props}>
      <View className={className} style={{ paddingBottom: insets.bottom }}>
        {children}
      </View>
    </KeyboardStickyView>
  );
}
