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

/** A route's header: Back when the stack can go back, the title, and trailing actions. */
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
    <View className="h-12 flex-row items-center gap-1 border-b border-border pr-1">
      {onBack ? (
        <Button variant="ghost" size="icon" onPress={onBack} accessibilityLabel={backLabel}>
          <Icon as={ArrowLeft} className="size-5 text-foreground" />
        </Button>
      ) : (
        <View className="w-3" />
      )}
      <Text
        className="flex-1 text-[17px] font-semibold"
        numberOfLines={1}
        accessibilityRole="header"
      >
        {title}
      </Text>
      {children}
    </View>
  );
}
