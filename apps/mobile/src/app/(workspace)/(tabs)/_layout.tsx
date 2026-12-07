import { View } from "react-native";

import { ReconnectingNotice } from "@/components/presence/reconnecting-notice";
import { WorkspaceTabBar } from "@/components/workspace/tab-bar";
import { routeFromSegments } from "@/features/workspace/apps";
import { useSegments } from "expo-router";
import { Tabs, type BottomTabBarProps } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const unstable_settings = { initialRouteName: "messages" };

function renderTabBar(props: BottomTabBarProps) {
  return <WorkspaceTabBar {...props} />;
}

/**
 * The web workspace says when live updates drop, on every app. A conversation or thread shows
 * the same notice over its messages, clear of its composer, so the shell never shows it twice.
 */
function ShellReconnectingNotice() {
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  if (routeFromSegments(segments) === "messages" && segments.some((s) => s === "[conversationId]"))
    return null;
  return (
    <View
      pointerEvents="none"
      className="absolute inset-x-0 h-14"
      // Above the tab bar, where the web shows it at the bottom of the app.
      style={{ bottom: insets.bottom + 68 }}
    >
      <ReconnectingNotice />
    </View>
  );
}

/**
 * Every workspace app is a tab with its own stack. The bar shows Chat, Agents, Tasks, Search,
 * Inbox and Apps; the other apps open from the Apps sheet. Switching tabs does not animate.
 */
export default function TabsLayout() {
  return (
    <View className="flex-1 bg-surface" testID="app-shell">
      <Tabs
        tabBar={renderTabBar}
        backBehavior="history"
        screenOptions={{ headerShown: false, animation: "none", lazy: true }}
      >
        <Tabs.Screen name="messages" />
        <Tabs.Screen name="agents" />
        <Tabs.Screen name="tasks" />
        <Tabs.Screen name="inbox" />
        <Tabs.Screen name="tables" />
        <Tabs.Screen name="files" />
        <Tabs.Screen name="interfaces" />
        <Tabs.Screen name="crm" />
        <Tabs.Screen name="interactions" />
        <Tabs.Screen name="calendar" />
        <Tabs.Screen name="contacts" />
        <Tabs.Screen name="settings" />
      </Tabs>
      <ShellReconnectingNotice />
    </View>
  );
}
