import type { AppId } from "@substrate/contracts/apps";
import type { AttentionSummary } from "@substrate/contracts/attention";

import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { View } from "react-native";

import { appIcons } from "./app-icons";
import { ShellSheet } from "./shell-sheet";
import { AvailabilityPage, UserMenuButton, UserMenuPage } from "./user-menu";
import { WorkspacesPage, WorkspaceSwitcherButton } from "./workspace-switcher";
import { useEnterMotion } from "@/components/motion";
import { AnimatedView } from "@/components/motion/animated-view";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { useSignOut } from "@/features/auth/use-auth-mutations";
import type { useActivateWorkspace } from "@/features/organizations/use-workspace-selection";
import {
  usePresencePreferences,
  useUpdatePresencePreferences,
} from "@/features/settings/presence-preferences";
import {
  contactsApp,
  inboxApp,
  settingsApp,
  visibleApps,
  type WorkspaceRoute,
} from "@/features/workspace/apps";
import { badgeLabel, type AppBadge } from "@/features/workspace/badges";
import type { Workspace } from "@/features/workspace/context";
import { cn } from "@/lib/utils";
import type { BottomSheetModal } from "@gorhom/bottom-sheet";
import { router } from "expo-router";
import { ArrowLeft, Search, type LucideIcon } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export type AppsSheetHandle = { present: () => void; dismiss: () => void };

type Page = "apps" | "workspaces" | "user" | "availability";
const pageTitles: Record<Page, string> = {
  apps: "Apps",
  workspaces: "Workspaces",
  user: "Account",
  availability: "Availability",
};
const parents: Partial<Record<Page, Page>> = {
  workspaces: "apps",
  user: "apps",
  availability: "user",
};

/** One destination of the grid, as the web's `Destination` with the rail button style. */
function AppTile({
  id,
  label,
  icon,
  badge,
  current = false,
  onPress,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: AppBadge;
  current?: boolean;
  onPress: () => void;
}) {
  return (
    <View className="w-1/3 p-1">
      <Button
        variant="ghost"
        className={cn(
          "h-auto min-h-16 flex-col gap-1 rounded-md border border-transparent px-1 py-2",
          current && "border-accent-foreground/15 bg-accent active:bg-accent",
        )}
        onPress={onPress}
        accessibilityLabel={badgeLabel(label, badge)}
        accessibilityState={{ selected: current }}
        testID={`apps-${id}`}
      >
        <View>
          <Icon
            as={icon}
            className={cn("size-5", current ? "text-accent-foreground" : "text-rail-foreground/70")}
          />
          {badge?.unread ? (
            <View
              className={cn(
                "absolute -right-1 -top-0.5 size-2 rounded-full border-2 border-surface",
                badge.tone === "warning" ? "bg-warning" : "bg-primary",
              )}
            />
          ) : null}
        </View>
        <Text
          className={cn(
            "text-xs font-medium",
            current ? "text-accent-foreground" : "text-rail-foreground/70",
          )}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Button>
    </View>
  );
}

/**
 * Every app the workspace shows, as the web's Apps dialog on phones: the workspace switcher and
 * user menu, Search, each enabled app with Contacts and Inbox, and Settings in the footer. The
 * switcher, the user menu and availability open as pages of the same sheet, with Back.
 */
export function AppsSheet({
  ref,
  workspace,
  user,
  enabledApps,
  badges,
  attention,
  currentRoute,
  switchWorkspace,
  signOut,
  onOpenApp,
}: {
  ref: Ref<AppsSheetHandle>;
  workspace: Workspace;
  user: { name: string; image?: string | null };
  enabledApps: readonly AppId[] | undefined;
  badges: Partial<Record<WorkspaceRoute, AppBadge>>;
  attention: AttentionSummary["organizations"];
  currentRoute: WorkspaceRoute | undefined;
  switchWorkspace: ReturnType<typeof useActivateWorkspace>;
  signOut: ReturnType<typeof useSignOut>;
  onOpenApp: (route: WorkspaceRoute) => void;
}) {
  const sheet = useRef<BottomSheetModal>(null);
  const [page, setPage] = useState<Page>("apps");
  const enter = useEnterMotion("fade");
  const insets = useSafeAreaInsets();
  const preferences = usePresencePreferences(workspace);
  const update = useUpdatePresencePreferences(workspace);
  useImperativeHandle(ref, () => ({
    present: () => sheet.current?.present(),
    dismiss: () => sheet.current?.dismiss(),
  }));
  function leave(go: () => void) {
    sheet.current?.dismiss();
    go();
  }
  const open = (route: WorkspaceRoute) => () => leave(() => onOpenApp(route));
  const parent = parents[page];
  return (
    <ShellSheet
      ref={sheet}
      label={pageTitles[page]}
      testID="apps-sheet"
      bottomInset={page !== "apps"}
      onDismiss={() => setPage("apps")}
    >
      <View className="min-h-11 flex-row items-center gap-1 px-4 pb-2">
        {parent ? (
          <Button
            variant="ghost"
            size="icon"
            className="-ml-3 size-11"
            accessibilityLabel={`Back to ${pageTitles[parent]}`}
            onPress={() => setPage(parent)}
          >
            <Icon as={ArrowLeft} className="size-5 text-foreground" />
          </Button>
        ) : null}
        <Text className="text-base font-semibold" role="heading">
          {pageTitles[page]}
        </Text>
      </View>
      <AnimatedView key={page} entering={enter}>
        {page === "apps" ? (
          <>
            <View className="mx-4 flex-row items-center gap-3 border-b border-border pb-4">
              <View className="min-w-0 flex-1">
                <WorkspaceSwitcherButton
                  organizationId={workspace.organizationId}
                  name={workspace.name}
                  attention={attention}
                  pending={switchWorkspace.isPending}
                  onPress={() => setPage("workspaces")}
                />
              </View>
              <UserMenuButton
                name={user.name}
                image={user.image}
                preferences={preferences.data}
                onPress={() => setPage("user")}
              />
            </View>
            <View className="flex-row flex-wrap px-3 py-3">
              <AppTile
                id="search"
                label="Search"
                icon={Search}
                onPress={() =>
                  leave(() =>
                    router.push({
                      pathname: "/search",
                      params: currentRoute ? { from: currentRoute } : {},
                    }),
                  )
                }
              />
              {visibleApps(enabledApps).map((app) => (
                <AppTile
                  key={app.id}
                  id={app.id}
                  label={app.label}
                  icon={appIcons[app.route]}
                  badge={badges[app.route]}
                  current={currentRoute === app.route}
                  onPress={open(app.route)}
                />
              ))}
              <AppTile
                id={contactsApp.id}
                label={contactsApp.label}
                icon={appIcons.contacts}
                current={currentRoute === contactsApp.route}
                onPress={open(contactsApp.route)}
              />
              <AppTile
                id={inboxApp.id}
                label={inboxApp.label}
                icon={appIcons.inbox}
                badge={badges.inbox}
                current={currentRoute === inboxApp.route}
                onPress={open(inboxApp.route)}
              />
            </View>
            <View
              className="border-t border-border bg-inset px-4 pt-3"
              style={{ paddingBottom: insets.bottom + 12 }}
            >
              <Button
                variant="ghost"
                className="min-h-12 justify-start gap-2 px-3"
                onPress={open(settingsApp.route)}
                testID="apps-settings"
              >
                <Icon as={appIcons.settings} className="size-4 text-foreground" />
                <Text>{settingsApp.label}</Text>
              </Button>
            </View>
          </>
        ) : null}
        {page === "workspaces" ? (
          <WorkspacesPage
            organizationId={workspace.organizationId}
            attention={attention}
            switchWorkspace={switchWorkspace}
            onChosen={() => sheet.current?.dismiss()}
            onManage={() => leave(() => router.push("/organizations"))}
          />
        ) : null}
        {page === "user" ? (
          <UserMenuPage
            name={user.name}
            image={user.image}
            workspaceName={workspace.name}
            preferences={preferences.data}
            preferencesError={preferences.isError}
            update={update}
            signOut={signOut}
            onAvailability={() => setPage("availability")}
            onUserSettings={() => leave(() => router.navigate("/settings/user"))}
            onOrganizationSettings={() => leave(() => router.navigate("/settings/organization"))}
            onSignedOut={() => leave(() => router.replace("/login"))}
          />
        ) : null}
        {page === "availability" ? (
          <AvailabilityPage
            preferences={preferences.data}
            update={update}
            onChosen={() => setPage("user")}
          />
        ) : null}
      </AnimatedView>
    </ShellSheet>
  );
}
