import type { ReactNode } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { ArrowLeft } from "lucide-react-native";
import { SafeAreaView } from "react-native-safe-area-context";

/**
 * A workspace route's frame. It owns the top safe area; the tab bar owns the bottom one, so routes
 * inside tabs never pad the bottom themselves.
 */
export function WorkspaceScreen({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]} testID={testID}>
      {children}
    </SafeAreaView>
  );
}

/**
 * A route's header, as the web phone pane header (`PageHeader variant="pane"`): 48dp, 16dp sides,
 * the `MobileBackButton` (a ghost `icon-sm`) when the stack can go back, the title as a 14px
 * medium heading, and trailing actions 2dp apart.
 */
export function ScreenHeader({
  title,
  onBack,
  backLabel = "Back",
  children,
}: {
  title: string;
  onBack?: () => void;
  backLabel?: string;
  children?: ReactNode;
}) {
  return (
    <View className="h-12 flex-row items-center gap-2 border-b border-border px-4">
      {onBack ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className="-ml-2"
          onPress={onBack}
          accessibilityLabel={backLabel}
        >
          <Icon as={ArrowLeft} />
        </Button>
      ) : null}
      <Text className="flex-1 text-sm font-medium" numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      {children ? <View className="flex-row items-center gap-0.5">{children}</View> : null}
    </View>
  );
}
