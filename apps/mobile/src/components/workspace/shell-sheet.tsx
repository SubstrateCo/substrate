import { surfaceTiming } from "@substrate/contracts/motion";

import type { ReactNode, Ref } from "react";

import { easeDrawer, timing } from "@/components/motion/curves";
import { useReduceMotion } from "@/components/motion/reduced-motion";
import { useTheme } from "@/theme";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";

function Backdrop(props: BottomSheetBackdropProps) {
  const { colors } = useTheme();
  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      opacity={1}
      pressBehavior="close"
      accessibilityLabel="Close sheet"
      style={[props.style, { backgroundColor: colors.overlay }]}
    />
  );
}

/**
 * A sheet of the workspace shell (Apps, the workspace switcher, the user menu). It sizes to its
 * content and slides with the web sheet timing.
 */
export function ShellSheet({
  ref,
  label,
  onDismiss,
  bottomInset = true,
  children,
  testID,
}: {
  ref: Ref<BottomSheetModal>;
  label: string;
  /** Pads the bottom safe area. Off when the content ends with a footer that pads it. */
  bottomInset?: boolean;
  onDismiss?: () => void;
  children: ReactNode;
  testID?: string;
}) {
  const { colors, metrics } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  return (
    <BottomSheetModal
      ref={ref}
      enableDynamicSizing
      topInset={insets.top}
      animationConfigs={timing(surfaceTiming.sheet.openMs, reduceMotion, easeDrawer)}
      overrideReduceMotion={reduceMotion}
      backdropComponent={Backdrop}
      backgroundStyle={{ backgroundColor: colors.surface, borderRadius: metrics.radius.xl }}
      handleIndicatorStyle={{ backgroundColor: colors["control-border"] }}
      accessibilityLabel={label}
      onDismiss={onDismiss}
    >
      <BottomSheetScrollView
        testID={testID}
        accessibilityViewIsModal
        contentContainerStyle={{ paddingBottom: bottomInset ? insets.bottom : 0 }}
      >
        {children}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}
