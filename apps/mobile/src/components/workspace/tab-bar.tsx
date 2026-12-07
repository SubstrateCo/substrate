import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, View } from "react-native";

import { appIcons } from "./app-icons";
import { AppsSheet, type AppsSheetHandle } from "./apps-sheet";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import {
  inboxApp,
  isWorkspaceRoute,
  navTabFor,
  primaryApps,
  type NavTab,
  type WorkspaceRoute,
} from "@/features/workspace/apps";
import { badgeLabel, type AppBadge } from "@/features/workspace/badges";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { useWorkspaceBadges } from "@/features/workspace/use-workspace-badges";
import { cn } from "@/lib/utils";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import type { BottomTabBarProps } from "expo-router/tabs";
import { LayoutGrid, Search, type LucideIcon } from "lucide-react-native";

function useKeyboardVisible() {
  const [visible, setVisible] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () =>
      setVisible(true),
    );
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setVisible(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

function tapFeedback() {
  if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
}

function TabButton({
  id,
  label,
  icon,
  badge,
  selected,
  onPress,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: AppBadge;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Button
      variant="ghost"
      className="h-14 min-w-0 flex-1 flex-col gap-1 rounded-lg px-0"
      onPress={onPress}
      accessibilityLabel={badgeLabel(label, badge)}
      role={selected === undefined ? "button" : "tab"}
      accessibilityState={selected === undefined ? undefined : { selected }}
      testID={`nav-${id}`}
    >
      <View>
        <Icon
          as={icon}
          className={cn("size-5", selected ? "text-primary" : "text-rail-foreground")}
        />
        {badge?.unread ? (
          <View
            className={cn(
              "absolute -right-1 -top-0.5 size-2 rounded-full border-2 border-rail",
              badge.tone === "warning" ? "bg-warning" : "bg-primary",
            )}
          />
        ) : null}
      </View>
      <Text
        className={cn("text-xs", selected ? "font-medium text-primary" : "text-rail-foreground")}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Button>
  );
}

/**
 * The phone navigation of the web layout: Chat, Agents, Tasks, Search, Inbox and Apps. Tapping a
 * tab reopens its stack where the person left it; tapping the current tab returns to its start.
 * It hides while the keyboard is up.
 */
export function WorkspaceTabBar({ state, navigation, insets }: BottomTabBarProps) {
  const workspace = useWorkspace();
  const apps = useWorkspaceApps(workspace);
  const badges = useWorkspaceBadges(workspace);
  const keyboardVisible = useKeyboardVisible();
  const sheet = useRef<AppsSheetHandle>(null);
  const focusedName = state.routes[state.index]?.name;
  const current: NavTab | undefined = isWorkspaceRoute(focusedName)
    ? navTabFor(focusedName)
    : undefined;

  function openTab(route: WorkspaceRoute) {
    tapFeedback();
    const target = state.routes.find((item) => item.name === route);
    if (!target) return;
    // The focused app's stack listens for this press and returns to its start.
    const event = navigation.emit({
      type: "tabPress",
      target: target.key,
      canPreventDefault: true,
    });
    if (focusedName !== route && !event.defaultPrevented) navigation.navigate(route);
  }

  const appBadges: Partial<Record<WorkspaceRoute, AppBadge>> = {
    messages: badges.messages,
    agents: badges.agents,
    inbox: badges.inbox,
  };

  return (
    <>
      {keyboardVisible ? null : (
        <View
          className="flex-row border-t border-border bg-rail px-1 pt-1"
          style={{ paddingBottom: Math.max(insets.bottom, 4) }}
          role="tablist"
          accessibilityLabel="Apps"
        >
          {primaryApps(apps.enabledApps).map((app) => (
            <TabButton
              key={app.id}
              id={app.id}
              label={app.id === "messages" ? "Chat" : app.label}
              icon={appIcons[app.route]}
              badge={appBadges[app.route]}
              selected={current === app.route}
              onPress={() => openTab(app.route)}
            />
          ))}
          <TabButton
            id="search"
            label="Search"
            icon={Search}
            onPress={() => {
              tapFeedback();
              router.push("/search");
            }}
          />
          <TabButton
            id="inbox"
            label={inboxApp.label}
            icon={appIcons.inbox}
            badge={badges.inbox}
            selected={current === "inbox"}
            onPress={() => openTab("inbox")}
          />
          <TabButton
            id="apps"
            label="Apps"
            icon={LayoutGrid}
            selected={current === "apps"}
            onPress={() => {
              tapFeedback();
              sheet.current?.present();
            }}
          />
        </View>
      )}
      <AppsSheet
        ref={sheet}
        enabledApps={apps.enabledApps}
        badges={appBadges}
        onOpenApp={(route) => openTab(route)}
      />
    </>
  );
}
