import { isOptionalApp } from "@substrate/contracts/apps";

import { useContext, type ReactNode } from "react";

import { ErrorState } from "../feedback/error-state";
import { notificationsApp, workspaceApps, type WorkspaceAppId } from "./workspace-apps";
import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { LoadingState } from "@/components/feedback/loading-state";
import { RealtimeContainerContext } from "@/components/realtime/realtime-container-context";
import { MobileWorkspaceNav } from "@/components/workspace/mobile-workspace-nav";
import { useOrganizationApps } from "@/components/workspace/organization-apps-context";
import { WorkspaceAppButton } from "@/components/workspace/workspace-app-button";
import { useMediaQuery } from "@/hooks/use-media-query";

export function WorkspaceShell({
  unavailable,
  switcher,
  userMenu,
  updateIndicator,
  error,
  loading = false,
  onRetry,
  children,
  hasUnreadNotifications = false,
  hasUnreadMessages = false,
  agentsNeedYou = false,
  workspaceName,
  searchable = false,
}: {
  unavailable: boolean;
  hasUnreadNotifications?: boolean;
  hasUnreadMessages?: boolean;
  agentsNeedYou?: boolean;
  workspaceName?: string;
  /** Shows Search in the phone navigation. The Electron title bar keeps its own search field. */
  searchable?: boolean;
  switcher: ReactNode;
  userMenu: ReactNode;
  updateIndicator?: ReactNode;
  error?: Error | null;
  loading?: boolean;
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
  const topApps = visibleApps.filter(({ id }) => id !== "agents");
  const bottomApps = visibleApps.filter(({ id }) => id === "agents");
  return (
    <main
      data-workspace-shell
      className="group/shell flex h-(--app-height) min-h-0 flex-col-reverse overflow-hidden bg-rail md:flex-row"
    >
      {desktop ? (
        <nav
          aria-label="Apps"
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- The bottom rail must clear the device safe area, which has no spacing token.
          className="z-20 flex min-h-0 w-full shrink-0 items-center gap-2 bg-rail px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-rail-foreground md:w-14 md:flex-col md:gap-3 md:overflow-x-hidden md:overflow-y-auto md:px-0 md:py-3 [&>*]:shrink-0"
        >
          {switcher}
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-contain md:contents">
            {topApps.map(({ id, ...app }) => (
              <WorkspaceAppButton key={id} {...app} {...badges[id]} />
            ))}
            <div className="ml-auto flex shrink-0 items-center gap-2 md:mt-auto md:ml-0 md:flex-col md:gap-3">
              {updateIndicator}
              {bottomApps.map(({ id, ...app }) => (
                <WorkspaceAppButton key={id} {...app} {...badges[id]} />
              ))}
              <WorkspaceAppButton {...notificationsApp} unread={hasUnreadNotifications} />
            </div>
          </div>
          {userMenu}
        </nav>
      ) : (
        <MobileWorkspaceNav
          apps={visibleApps}
          badges={badges}
          hasUnreadNotifications={hasUnreadNotifications}
          switcher={switcher}
          userMenu={userMenu}
          updateIndicator={updateIndicator}
          workspaceName={workspaceName}
          onSearch={searchable ? () => openSearch("all") : undefined}
        />
      )}
      <div
        ref={realtimeContainerRef}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface md:rounded-tl-2xl"
      >
        {loading && (
          <div className="box-content flex h-14 shrink-0 items-center border-b px-3 *:flex-1">
            <LoadingState label="Loading workspace details" variant="compact" rows={1} />
          </div>
        )}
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
        {!unavailable && children}
      </div>
    </main>
  );
}
