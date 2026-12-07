import type { AppId } from "@substrate/contracts/apps";

import { useImperativeHandle, useRef, type Ref } from "react";
import { View } from "react-native";

import { appIcons } from "./app-icons";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import {
  contactsApp,
  inboxApp,
  settingsApp,
  visibleApps,
  type WorkspaceRoute,
} from "@/features/workspace/apps";
import { badgeLabel, type AppBadge } from "@/features/workspace/badges";
import { useWorkspace } from "@/features/workspace/context";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { router } from "expo-router";
import { ChevronDown, Moon, Search, Sun, type LucideIcon } from "lucide-react-native";
import { ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export type AppsSheetHandle = { present: () => void; dismiss: () => void };

function Backdrop(props: BottomSheetBackdropProps) {
  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      pressBehavior="close"
    />
  );
}

function AppTile({
  id,
  label,
  icon,
  badge,
  onPress,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: AppBadge;
  onPress: () => void;
}) {
  return (
    <View className="w-1/3 p-1">
      <Button
        variant="ghost"
        className="h-20 flex-col gap-1.5 rounded-lg px-1"
        onPress={onPress}
        accessibilityLabel={badgeLabel(label, badge)}
        testID={`apps-${id}`}
      >
        <View>
          <Icon as={icon} className="size-5 text-foreground" />
          {badge?.unread ? (
            <View
              className={cn(
                "absolute -right-1 -top-0.5 size-2 rounded-full",
                badge.tone === "warning" ? "bg-warning" : "bg-primary",
              )}
            />
          ) : null}
        </View>
        <Text className="text-xs" numberOfLines={1}>
          {label}
        </Text>
      </Button>
    </View>
  );
}

/** The account controls of the Apps sheet. A user menu with profile and sign-out goes here. */
function UserMenuSlot() {
  const theme = useTheme();
  const dark = theme.colorScheme === "dark";
  return (
    <Button
      variant="ghost"
      size="icon"
      onPress={() => theme.setColorScheme(dark ? "light" : "dark")}
      accessibilityLabel={dark ? "Use light theme" : "Use dark theme"}
      testID="theme-toggle"
    >
      <Icon as={dark ? Sun : Moon} className="size-5 text-muted-foreground" />
    </Button>
  );
}

/**
 * Every app the workspace shows, as the web's Apps dialog lists them: the workspace switcher and
 * user menu, Search, each enabled app with Contacts and Inbox, and Settings.
 */
export function AppsSheet({
  ref,
  enabledApps,
  badges,
  onOpenApp,
}: {
  ref: Ref<AppsSheetHandle>;
  enabledApps: readonly AppId[] | undefined;
  badges: Partial<Record<WorkspaceRoute, AppBadge>>;
  onOpenApp: (route: WorkspaceRoute) => void;
}) {
  const modal = useRef<BottomSheetModal>(null);
  const workspace = useWorkspace();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  useImperativeHandle(ref, () => ({
    present: () => modal.current?.present(),
    dismiss: () => modal.current?.dismiss(),
  }));
  function leave(go: () => void) {
    modal.current?.dismiss();
    go();
  }
  const open = (route: WorkspaceRoute) => () => leave(() => onOpenApp(route));
  return (
    <BottomSheetModal
      ref={modal}
      enableDynamicSizing
      overrideReduceMotion={ReduceMotion.System}
      backdropComponent={Backdrop}
      backgroundStyle={{ backgroundColor: colors.surface }}
      handleIndicatorStyle={{ backgroundColor: colors.border }}
      accessibilityLabel="Apps"
    >
      <BottomSheetView style={{ paddingBottom: insets.bottom + 8 }} testID="apps-sheet">
        <Text className="px-4 pb-2 text-[17px] font-semibold" accessibilityRole="header">
          Apps
        </Text>
        <View className="flex-row items-center gap-2 border-b border-border px-2 pb-3">
          <Button
            variant="ghost"
            className="min-w-0 flex-1 justify-start gap-2 px-2"
            onPress={() => leave(() => router.push("/organizations"))}
            accessibilityLabel={`Workspace: ${workspace.name}`}
            testID="workspace-menu"
          >
            <Text className="text-base font-semibold" numberOfLines={1}>
              {workspace.name}
            </Text>
            <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
          </Button>
          <UserMenuSlot />
        </View>
        <View className="flex-row flex-wrap px-3 py-2">
          <AppTile
            id="search"
            label="Search"
            icon={Search}
            onPress={() => leave(() => router.push("/search"))}
          />
          {visibleApps(enabledApps).map((app) => (
            <AppTile
              key={app.id}
              id={app.id}
              label={app.label}
              icon={appIcons[app.route]}
              badge={badges[app.route]}
              onPress={open(app.route)}
            />
          ))}
          <AppTile
            id={contactsApp.id}
            label={contactsApp.label}
            icon={appIcons.contacts}
            onPress={open(contactsApp.route)}
          />
          <AppTile
            id={inboxApp.id}
            label={inboxApp.label}
            icon={appIcons.inbox}
            badge={badges.inbox}
            onPress={open(inboxApp.route)}
          />
        </View>
        <View className="border-t border-border px-2 pt-2">
          <Button
            variant="ghost"
            className="justify-start gap-3 px-3"
            onPress={open(settingsApp.route)}
            testID="apps-settings"
          >
            <Icon as={appIcons.settings} className="size-4 text-foreground" />
            <Text>{settingsApp.label}</Text>
          </Button>
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
}
