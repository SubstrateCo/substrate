import type { ReactNode } from "react";
import { View } from "react-native";

import { ThemeControl } from "@/components/settings/theme-control";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Rect } from "react-native-svg";

function SubstrateMark() {
  const { colors } = useTheme();
  const fill = colors["primary-foreground"];
  return (
    <View className="size-6 overflow-hidden rounded-md bg-primary shadow-sm">
      <Svg width={24} height={24} viewBox="0 0 24 24" accessible={false}>
        <Rect x={6} y={6} width={5} height={5} rx={1.25} fill={fill} />
        <Rect x={13} y={6} width={5} height={5} rx={1.25} fill={fill} opacity={0.6} />
        <Rect x={6} y={13} width={5} height={5} rx={1.25} fill={fill} opacity={0.6} />
        <Rect x={13} y={13} width={5} height={5} rx={2.5} fill={fill} />
      </Svg>
    </View>
  );
}

/**
 * The frame of every guest and account page, as the web `AuthFrame`: the theme control, the
 * Substrate mark with account actions, a card with the title, and links under it. The page
 * scrolls the focused field and the button after it above the keyboard.
 */
export function AuthFrame({
  title,
  description,
  actions,
  footer,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-background">
      <KeyboardAwareScrollView
        bottomOffset={96}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + 64,
          paddingBottom: insets.bottom + 48,
        }}
      >
        <View className="mx-auto w-full max-w-md px-4">
          <View className="mb-5 min-h-8 flex-row flex-wrap items-center justify-between gap-2">
            <View className="flex-row items-center gap-2">
              <SubstrateMark />
              <Text className="text-sm font-medium" numberOfLines={1}>
                Substrate
              </Text>
            </View>
            {actions ? (
              <View
                accessibilityLabel="Account"
                className="ml-auto flex-row flex-wrap items-center justify-end gap-1"
              >
                {actions}
              </View>
            ) : null}
          </View>
          <View className="gap-6 rounded-xl border border-border bg-card py-6">
            <View className="gap-1 px-4">
              <Text role="heading" aria-level={1} className="text-xl font-medium">
                {title}
              </Text>
              {description ? (
                <Text className="text-sm text-muted-foreground">{description}</Text>
              ) : null}
            </View>
            {children ? <View className="gap-5 px-4">{children}</View> : null}
          </View>
          {footer ? <View className="mt-5 items-center">{footer}</View> : null}
        </View>
      </KeyboardAwareScrollView>
      <View className="absolute right-4" style={{ top: insets.top + 16 }}>
        <ThemeControl iconOnly />
      </View>
    </View>
  );
}
