import type { ReactNode } from "react";
import { View } from "react-native";

import { Text } from "@/components/ui/text";
import { ScreenHeader, WorkspaceScreen } from "@/components/workspace/screen";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";

/**
 * One settings page, as the web `SettingsPanel`: the title in the header with Back, the
 * description, then its sections. Fields scroll above the keyboard.
 */
export function SettingsPage({
  title,
  description,
  back = true,
  actions,
  children,
}: {
  title: string;
  description?: string;
  /** The Settings start screen has none; tapping the tab returns to it. */
  back?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen>
      <ScreenHeader
        title={title}
        onBack={back ? () => navigation.back("/settings/user") : undefined}
      >
        {actions}
      </ScreenHeader>
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          gap: 24,
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: 40,
        }}
      >
        {description ? <Text className="text-sm text-muted-foreground">{description}</Text> : null}
        {children}
      </KeyboardAwareScrollView>
    </WorkspaceScreen>
  );
}

/**
 * A setting with a title, a description, and its own controls under them, as the web
 * `SettingsDetail`. Place it in a `SettingsSection`.
 */
export function SettingsBlock({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <View className="gap-3 px-4 py-4">
      <View className="gap-0.5">
        <Text role="heading" className="text-sm font-medium">
          {title}
        </Text>
        {description ? <Text className="text-sm text-muted-foreground">{description}</Text> : null}
      </View>
      {children}
    </View>
  );
}
