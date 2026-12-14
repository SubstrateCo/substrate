import { needsYouCount } from "@substrate/contracts/agent-work";
import { isOptionalApp } from "@substrate/contracts/apps";
import type { ShortcutId } from "@substrate/contracts/desktop/shortcuts";

import { useHotkeys } from "@tanstack/react-hotkeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, type LinkProps } from "@tanstack/react-router";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { ErrorState } from "../feedback/states/error-state";
import { notificationsApp, workspaceApps, type WorkspaceAppId } from "./apps/workspace-apps";
import { MobileWorkspaceHeader, MobileWorkspaceSearch } from "./mobile-workspace-header";
import { MobileWorkspaceNav, type AppBadge } from "./mobile-workspace-nav";
import { isAccessFailure, isBillingRequired } from "@/api/access-failure";
import { WorkspaceAttentionDock } from "@/components/agent-work/attention/workspace-attention-dock";
import type { HeaderAgentActivity } from "@/components/agent-work/conversation/header-activity";
import { WorkspaceActivity } from "@/components/agent-work/workspace-activity";
import {
  MobileActivityTargets,
  WorkspaceActivityContext,
} from "@/components/agent-work/workspace-activity-context";
import { WorkspaceBillingSetup } from "@/components/billing/workspace-billing-setup";
import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import {
  WorkspaceSearchProvider,
  WorkspaceTools,
} from "@/components/context/search/workspace-tools";
import { DesktopUpdateRail } from "@/components/desktop-updates/desktop-updates";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { FloatingNotice, FloatingNoticeLayer } from "@/components/feedback/floating-notice";
import { FloatingNoticeContext } from "@/components/feedback/floating-notice-context";
import { MobileWorkspaceControls } from "@/components/layout/mobile-workspace-controls";
import { WorkspaceSheets, WorkspaceSheetLayer } from "@/components/layout/sheet/workspace-sheets";
import { WorkspaceDockPosition } from "@/components/layout/workspace-dock-position";
import { MeetingRingInbox } from "@/components/meetings/ringing/meeting-ring-inbox";
import {
  MobileChatPosition,
  createChatPositions,
} from "@/components/messaging/conversations/sidebar/mobile-chat-position";
import { OrganizationSwitcher } from "@/components/organizations/switcher/organization-switcher";
import { useActorPresence } from "@/components/presence/use-presence";
import { phoneViewport } from "@/components/pwa/phone-viewport";
import { RealtimeContainerContext } from "@/components/realtime/realtime-container-context";
import { appHotkeys } from "@/components/shortcuts/app-hotkeys";
import { ShortcutKeys } from "@/components/shortcuts/shortcut-keys";
import { ariaKeyShortcuts, useShortcut } from "@/components/shortcuts/use-shortcut";
import { Button } from "@/components/ui/button";
import { isExperimentalApp } from "@/components/workspace/apps/experimental-apps";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { UserMenu } from "@/components/workspace/user-menu";
import { useMediaQuery } from "@/hooks/use-media-query";
import { attentionBridge, windowBridge } from "@/lib/desktop/bridges";
import { localTimeZone } from "@/lib/format/date";
import { applyAppBadge } from "@/lib/push/app-badge";
import { useAgentWorkBridgeSync } from "@/queries/agent-work/bridge/sync";
import { needsYouOptions } from "@/queries/agent-work/server";
import { attentionOptions } from "@/queries/attention/options";
import { queryKeys } from "@/queries/keys";
import { unreadCountsOptions } from "@/queries/messaging/unread/read-state";
import { useUpdateAccountNotificationPreferences } from "@/queries/notifications/preferences";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { trialExpiryDelay } from "@/queries/organizations/trial-expiry";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import { Search } from "lucide-react";

export function WorkspaceFrame({
  userId,
  organizationId,
  name,
  image,
  children,
}: {
  userId: string;
  organizationId?: string | null;
  name: string;
  image?: string | null;
  children: ReactNode;
}) {
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const queryClient = useQueryClient();
  useEffect(() => {
    const delay = trialExpiryDelay(organization.data?.billing, organization.dataUpdatedAt);
    if (delay === null || !organizationId || organization.error) return;
    const timer = setTimeout(() => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.organizationSummary(organizationId),
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [
    organizationId,
    organization.data,
    organization.dataUpdatedAt,
    organization.error,
    queryClient,
  ]);
  const actorId = organization.data?.actorId;
  const presence = useActorPresence(actorId ? [actorId] : [], "self");
  // The rail shows only whether there is any; the frame re-renders when that flips.
  const unreadMessages = useQuery({
    ...unreadCountsOptions(organizationId),
    select: (rows) => rows.some((row) => row.badgeCount > 0),
  });
  // An agent whose status is needs_you has an open request or a turn that needs attention, which
  // the list shows, so "any" needs no status read.
  const needsYou = useQuery({
    ...needsYouOptions(userId, organizationId),
    select: (needs) => needsYouCount(needs, undefined) > 0,
  });
  useAgentWorkBridgeSync(userId, organizationId);
  useAppShortcuts();
  const attention = useDesktopAttention(userId, organizationId ?? null);
  useAccountTimeZone(userId, attention?.timeZone);
  const showSearch = !!organizationId && !isAccessFailure(organization.error);
  const realtimeContainerRef = useContext(RealtimeContainerContext);
  const [noticeLayer, setNoticeLayer] = useState<HTMLDivElement | null>(null);
  const [agentPresence, setAgentPresence] = useState<readonly HeaderAgentActivity[]>([]);
  const apps = useOrganizationApps();
  const desktop = useMediaQuery("(min-width: 768px)");
  const [chatPosition] = useState(createChatPositions);
  const [workspace, setWorkspace] = useState<HTMLElement | null>(null);
  const [desktopActivity, setDesktopActivity] = useState<HTMLElement | null>(null);
  const browserDesktop = desktop && !windowBridge();
  const [conversation, setConversation] = useState<HTMLDivElement | null>(null);
  const [thread, setThread] = useState<HTMLDivElement | null>(null);
  const agentsNeedYou = !needsYou.error && !!needsYou.data;
  const badges: Partial<Record<WorkspaceAppId, AppBadge>> = {
    messages: {
      unread: !unreadMessages.error && !!unreadMessages.data,
      unreadLabel: "unread messages",
    },
    agents: { unread: agentsNeedYou, unreadLabel: "needs you", dotTone: "warning" },
  };
  const visibleApps = workspaceApps.filter(({ id }) => !isOptionalApp(id) || apps.enabled(id));
  const focusCount =
    attention?.organizations.find((row) => row.organizationId === organizationId)?.count ?? 0;
  const inboxBadge = {
    unread: focusCount > 0,
    unreadLabel: agentsNeedYou ? "needs your action" : "needs your attention",
    dotTone: agentsNeedYou ? ("warning" as const) : ("primary" as const),
  };
  const switcher = organizationId ? (
    <OrganizationSwitcher
      organizationId={organizationId}
      attention={attention?.organizations ?? []}
    />
  ) : (
    <Link to="/organizations" aria-label="Workspaces">
      OS
    </Link>
  );
  if (isBillingRequired(organization.error)) return <Navigate to="/billing-locked" replace />;
  const userMenu = (
    <UserMenu
      name={name}
      image={image}
      organizationId={organizationId}
      showOrganizationSettings={!!organization.data}
      organizationName={organization.data?.name}
      presence={actorId ? (presence[actorId] ?? "unknown") : undefined}
    />
  );
  return (
    <WorkspaceDockPosition>
      <WorkspaceSheets>
        <WorkspaceActivityContext value={setAgentPresence}>
          <WorkspaceSearchProvider>
            <div
              className={
                browserDesktop
                  ? "flex h-(--app-height) min-h-0 flex-col overflow-hidden bg-rail"
                  : "contents"
              }
            >
              {browserDesktop && (
                <header
                  ref={setDesktopActivity}
                  aria-label="Agent activity"
                  className="shrink-0 empty:hidden"
                />
              )}
              <main
                ref={desktop ? undefined : phoneViewport}
                data-workspace-shell
                className={cn(
                  "group/shell flex min-h-0 flex-col-reverse overflow-hidden bg-rail md:flex-row",
                  browserDesktop ? "flex-1" : "h-(--app-height)",
                )}
              >
                {desktop ? (
                  <nav
                    aria-label="Apps"
                    className="z-20 flex min-h-0 w-full shrink-0 items-center gap-2 bg-rail px-2 pt-2 pb-safe-2 text-rail-foreground md:w-14 md:flex-col md:gap-3 md:overflow-x-hidden md:overflow-y-auto md:px-0 md:py-3 [&>*]:shrink-0"
                  >
                    {switcher}
                    <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-contain md:contents">
                      {visibleApps.map(({ id, ...app }) => (
                        <WorkspaceAppButton
                          key={id}
                          {...app}
                          {...badges[id]}
                          experimental={isExperimentalApp(id)}
                        />
                      ))}
                      <div className="ml-auto flex shrink-0 items-center gap-2 md:mt-auto md:ml-0 md:flex-col md:gap-3">
                        {showSearch && <WorkspaceSearchButton />}
                        <DesktopUpdateRail />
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
                    searchable={showSearch}
                  />
                )}
                <div
                  ref={realtimeContainerRef}
                  data-workspace-surface
                  className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface pt-safe-0 md:rounded-tl-2xl"
                >
                  {!desktop && <MobileWorkspaceHeader activityRef={setWorkspace} />}
                  <FloatingNoticeContext value={noticeLayer}>
                    {showSearch && (
                      <WorkspaceTools
                        key={`tools:${organizationId}`}
                        organizationId={organizationId}
                        userId={userId}
                      />
                    )}
                    {organizationId && <MeetingRingInbox organizationId={organizationId} />}
                    <WorkspaceBillingSetup
                      organizationId={organizationId}
                      notice={organization.data?.billing}
                      owner={organization.data?.role === "owner"}
                    />
                    {organizationId && !isAccessFailure(organization.error) && (
                      <WorkspaceActivity
                        desktopTarget={browserDesktop ? desktopActivity : undefined}
                        mobileTarget={desktop ? undefined : (workspace ?? thread ?? conversation)}
                        compact={!workspace && !desktop}
                        key={`activity:${organizationId}`}
                        userId={userId}
                        organizationId={organizationId}
                        presence={agentPresence}
                        owner={{ userId, name, image }}
                      />
                    )}
                    {organization.error && (
                      <FloatingNotice className="p-3">
                        <ErrorState
                          variant="compact"
                          title="Couldn’t load workspace details"
                          description="Some workspace controls may be unavailable. Try again to update your workspace details."
                          onRetry={() => void organization.refetch()}
                        />
                      </FloatingNotice>
                    )}
                    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                      <MobileChatPosition value={chatPosition}>
                        <MobileActivityTargets
                          value={
                            desktop ? null : { conversation: setConversation, thread: setThread }
                          }
                        >
                          <MobileWorkspaceControls
                            value={{
                              search: !desktop && showSearch ? <MobileWorkspaceSearch /> : null,
                              switcher: desktop ? null : switcher,
                            }}
                          >
                            {!isAccessFailure(organization.error) && children}
                          </MobileWorkspaceControls>
                        </MobileActivityTargets>
                      </MobileChatPosition>
                      <WorkspaceSheetLayer />
                      <FloatingNoticeLayer ref={setNoticeLayer} />
                    </div>
                    {organizationId && !isAccessFailure(organization.error) && (
                      <WorkspaceAttentionDock
                        key={`attention:${userId}:${organizationId}`}
                        userId={userId}
                        organizationId={organizationId}
                      />
                    )}
                  </FloatingNoticeContext>
                </div>
              </main>
            </div>
          </WorkspaceSearchProvider>
        </WorkspaceActivityContext>
      </WorkspaceSheets>
    </WorkspaceDockPosition>
  );
}

function WorkspaceAppButton({
  label,
  icon: Icon,
  to,
  shortcut,
  experimental = false,
  unread = false,
  unreadLabel = "unread notifications",
  dotTone = "primary",
}: {
  label: string;
  icon: LucideIcon;
  to: NonNullable<LinkProps["to"]>;
  shortcut: ShortcutId;
  experimental?: boolean;
  unread?: boolean;
  unreadLabel?: string;
  dotTone?: AppBadge["dotTone"];
}) {
  const hotkey = useShortcut(shortcut);
  const accessibleLabel = experimental ? `${label} (Experimental)` : label;
  return (
    <ActionTooltip
      label={
        <>
          {accessibleLabel}
          {hotkey && <ShortcutKeys hotkey={hotkey} />}
        </>
      }
      side="right"
    >
      <Button variant="rail" size="icon-lg" className="relative" asChild>
        <Link
          to={to}
          activeOptions={{ includeSearch: false }}
          activeProps={{ "aria-current": "page" }}
          aria-label={unread ? `${accessibleLabel}, ${unreadLabel}` : accessibleLabel}
          aria-keyshortcuts={hotkey ? ariaKeyShortcuts(hotkey) : undefined}
        >
          <Icon className="size-4" />
          {unread && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-2 right-2 size-2 rounded-full ring-2 ring-rail",
                dotTone === "warning" ? "bg-warning" : "bg-primary",
              )}
            />
          )}
        </Link>
      </Button>
    </ActionTooltip>
  );
}

function WorkspaceSearchButton() {
  const search = useWorkspaceSearch();
  const hotkey = useShortcut("search.open");
  return (
    <ActionTooltip
      label={
        <>
          Search
          {hotkey && <ShortcutKeys hotkey={hotkey} />}
        </>
      }
      side="right"
    >
      <Button
        variant="rail"
        size="icon-lg"
        aria-label="Search"
        aria-keyshortcuts={hotkey ? ariaKeyShortcuts(hotkey) : undefined}
        onClick={() => search.openSearch("all")}
      >
        <Search aria-hidden="true" className="size-4" />
      </Button>
    </ActionTooltip>
  );
}

// Text fields, menus, and listboxes keep their keys through `ignoreInputs`. Open dialogs own the
// keyboard too, so a sequence typed inside one does not leave it.
function inDialog(target: EventTarget | null) {
  return target instanceof Element && !!target.closest("[role=dialog], [role=alertdialog]");
}

function useAppShortcuts() {
  const navigate = useNavigate();
  const apps = useOrganizationApps();
  useHotkeys(
    [...workspaceApps, notificationsApp].map((app) => ({
      hotkey: appHotkeys[app.shortcut],
      callback: (event: KeyboardEvent) => {
        if (inDialog(event.target)) return;
        if ("id" in app && isOptionalApp(app.id) && !apps.enabled(app.id)) return;
        void navigate({ to: app.to });
      },
    })),
    { ignoreDefaultPrevented: true },
  );
}

function useDesktopAttention(userId: string, organizationId: string | null) {
  const bridge = attentionBridge();
  const live = useRealtimeLive(organizationId);
  const summary = useQuery(attentionOptions(userId, organizationId, live));
  const count = isAccessFailure(summary.error) ? 0 : summary.data?.count;
  useEffect(() => {
    if (count === undefined) return;
    // The installed web app has no desktop bridge, so it badges its own icon.
    if (bridge) void bridge.set({ userId, count }).catch(() => {});
    else void applyAppBadge(count);
  }, [bridge, userId, count]);
  useEffect(
    () => () => {
      if (bridge) void bridge.set({ userId, count: 0 }).catch(() => {});
      else void applyAppBadge(0);
    },
    [bridge, userId],
  );
  return isAccessFailure(summary.error) ? undefined : summary.data;
}

/**
 * Stores this device's time zone on the account once it differs, so attention counts what is due
 * today on the person's own day. `stored` comes with the attention summary, so no settings read is
 * needed; it is `undefined` until the summary loads.
 */
function useAccountTimeZone(userId: string, stored: string | null | undefined) {
  const client = useQueryClient();
  const { mutate } = useUpdateAccountNotificationPreferences(userId);
  const sent = useRef<string>(undefined);
  useEffect(() => {
    const timeZone = localTimeZone();
    if (stored === undefined || stored === timeZone || sent.current === timeZone) return;
    sent.current = timeZone;
    mutate(
      { timeZone },
      { onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.attention(userId) }) },
    );
  }, [client, mutate, stored, userId]);
}
