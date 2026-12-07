import { View } from "react-native";

import { WorkspaceTabBar } from "@/components/workspace/tab-bar";
import { Tabs, type BottomTabBarProps } from "expo-router/tabs";

export const unstable_settings = { initialRouteName: "messages" };

function renderTabBar(props: BottomTabBarProps) {
  return <WorkspaceTabBar {...props} />;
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
    </View>
  );
}
