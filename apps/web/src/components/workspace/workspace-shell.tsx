import { isOptionalApp } from "@substrate/contracts/apps";

import { useContext, type ReactNode } from "react";

import { ErrorState } from "../feedback/states/error-state";
import { notificationsApp, workspaceApps, type WorkspaceAppId } from "./apps/workspace-apps";
import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { MeetingNativeShare } from "@/components/meetings/meeting-native-share";
import { MeetingRingInbox } from "@/components/meetings/ringing/meeting-ring-inbox";
import { MeetingWorkspaceSurface } from "@/components/meetings/meeting-workspace-surface";
import { RealtimeContainerContext } from "@/components/realtime/realtime-container-context";
import { MobileWorkspaceNav } from "@/components/workspace/mobile-workspace-nav";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { WorkspaceAppButton } from "@/components/workspace/apps/workspace-app-button";
import { useMediaQuery } from "@/hooks/use-media-query";

export function WorkspaceShell({
  unavailable,
  switcher,
  userMenu,
  updateIndicator,
  error,
  onRetry,
  children,
  hasUnreadNotifications = false,
  hasUnreadMessages = false,
  agentsNeedYou = false,
  workspaceName,
  searchable = false,
  organizationId,
  tools,
}: {
  unavailable: boolean;
  hasUnreadNotifications?: boolean;
  hasUnreadMessages?: boolean;
  agentsNeedYou?: boolean;
  workspaceName?: string;
  /** Shows Search in the phone navigation. The Electron title bar keeps its own search field. */
  searchable?: boolean;
  organizationId?: string | null;
  tools?: ReactNode;
  switcher: ReactNode;
  userMenu: ReactNode;
  updateIndicator?: ReactNode;
  error?: Error | null;
  onRetry?: () => void;
  children: ReactNode;
}) {
  const realtimeContainerRef = useContext(RealtimeContainerContext);
  const apps = useOrganizationApps();
  const { openSearch } = useWorkspaceSearch();
  const desktop = useMediaQuery("(min-width: 768px)");
  const badges: Partial<
    Record<
      WorkspaceAppId,
      { unread: boolean; unreadLabel?: string; dotTone?: "primary" | "warning" }
    >
  > = {
    messages: { unread: hasUnreadMessages, unreadLabel: "unread messages" },
    agents: { unread: agentsNeedYou, unreadLabel: "needs you", dotTone: "warning" },
  };
  const visibleApps = workspaceApps.filter(({ id }) => !isOptionalApp(id) || apps.enabled(id));
  const inboxBadge = {
    unread: hasUnreadNotifications || agentsNeedYou,
    unreadLabel: agentsNeedYou ? "needs your action" : "unread updates",
    dotTone: agentsNeedYou ? ("warning" as const) : ("primary" as const),
  };
  return (
    <main
      data-workspace-shell
      className="group/shell flex h-(--app-height) min-h-0 flex-col-reverse overflow-hidden bg-rail md:flex-row"
    >
      {desktop ? (
        <nav
          aria-label="Apps"
          className="z-20 flex min-h-0 w-full shrink-0 items-center gap-2 bg-rail px-2 pt-2 pb-safe-2 text-rail-foreground md:w-14 md:flex-col md:gap-3 md:overflow-x-hidden md:overflow-y-auto md:px-0 md:py-3 [&>*]:shrink-0"
        >
          {switcher}
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-contain md:contents">
            {visibleApps.map(({ id, ...app }) => (
              <WorkspaceAppButton key={id} {...app} {...badges[id]} />
            ))}
            <div className="ml-auto flex shrink-0 items-center gap-2 md:mt-auto md:ml-0 md:flex-col md:gap-3">
              {updateIndicator}
              <WorkspaceAppButton {...notificationsApp} {...inboxBadge} />
            </div>
          </div>
          {userMenu}
        </nav>
      ) : (
        <MobileWorkspaceNav
          apps={visibleApps}
          badges={badges}
          inboxBadge={inboxBadge}
          switcher={switcher}
          userMenu={userMenu}
          updateIndicator={updateIndicator}
          workspaceName={workspaceName}
          onSearch={searchable ? () => openSearch("all") : undefined}
        />
      )}
      <div
        ref={realtimeContainerRef}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface pt-safe-0 md:rounded-tl-2xl"
      >
        <MeetingNativeShare />
        {tools}
        {organizationId && <MeetingRingInbox organizationId={organizationId} />}
        {error && (
          <div className="shrink-0 p-3">
            <ErrorState
              variant="compact"
              title="Couldn’t load workspace details"
              description="Some workspace controls may be unavailable. Try again to update your workspace details."
              onRetry={onRetry}
            />
          </div>
        )}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <MeetingWorkspaceSurface />
          {!unavailable && children}
        </div>
      </div>
    </main>
  );
}
