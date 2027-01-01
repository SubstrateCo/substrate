import { needsYouCount } from "@substrate/contracts/agent-work";
import { isOptionalApp } from "@substrate/contracts/apps";

import { useHotkeys } from "@tanstack/react-hotkeys";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { ErrorState } from "../feedback/states/error-state";
import { notificationsApp, workspaceApps, type WorkspaceAppId } from "./apps/workspace-apps";
import { DesktopWorkspaceNav } from "./desktop-workspace-nav";
import { MobileWorkspaceHeader, MobileWorkspaceSearch } from "./mobile-workspace-header";
import { MobileWorkspaceNav } from "./mobile-workspace-nav";
import type { AppBadge } from "./workspace-navigation";
import { isAccessFailure, isBillingRequired } from "@/api/access-failure";
import { WorkspaceAttentionDock } from "@/components/agent-work/attention/workspace-attention-dock";
import type { HeaderAgentActivity } from "@/components/agent-work/conversation/header-activity";
import { WorkspaceActivity } from "@/components/agent-work/workspace-activity";
import {
  MobileActivityTargets,
  WorkspaceActivityContext,
} from "@/components/agent-work/workspace-activity-context";
import { FloatingNotice, FloatingNoticeLayer } from "@/components/feedback/floating-notice";
import { FloatingNoticeContext } from "@/components/feedback/floating-notice-context";
import { WorkspaceSheets, WorkspaceSheetLayer } from "@/components/layout/sheet/workspace-sheets";
import { MobileWorkspaceControls } from "@/components/layout/workspace/mobile-workspace-controls";
import { WorkspaceDockPosition } from "@/components/layout/workspace/workspace-dock-position";
import { MeetingRingInbox } from "@/components/meetings/ringing/meeting-ring-inbox";
import {
  MobileChatPosition,
  createChatPositions,
} from "@/components/messaging/conversations/sidebar/mobile-chat-position";
import { OrganizationSwitcher } from "@/components/organizations/switcher/organization-switcher";
import { useActorPresence } from "@/components/presence/use-presence";
import { phoneViewport } from "@/components/pwa/phone-viewport";
import { RealtimeContainerContext } from "@/components/realtime/realtime-container-context";
import { WorkspaceSearchProvider, WorkspaceTools } from "@/components/search/workspace-tools";
import { appHotkeys } from "@/components/shortcuts/app-hotkeys";
import { setBrowserChromeSurface } from "@/components/theme/theme-store";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { UserMenu } from "@/components/workspace/user-menu";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { calendarHealth } from "@/lib/calendar/health";
import { attentionBridge, windowBridge } from "@/lib/desktop/bridges";
import { localTimeZone } from "@/lib/format/date";
import { applyAppBadge } from "@/lib/push/app-badge";
import { useAgentWorkBridgeSync } from "@/queries/agent-work/bridge/sync";
import { needsYouOptions } from "@/queries/agent-work/server";
import { attentionOptions } from "@/queries/attention/options";
import { calendarSettingsOptions } from "@/queries/calendar/options";
import { inboxZeroOptions } from "@/queries/inbox-zero";
import { queryKeys } from "@/queries/keys";
import { unreadCountsOptions } from "@/queries/messaging/unread/read-state";
import { useUpdateAccountNotificationPreferences } from "@/queries/notifications/preferences";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { trialExpiryDelay } from "@/queries/organizations/trial-expiry";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";

function useWorkspaceOrganization(organizationId?: string | null) {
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
  return organization;
}

function showBadge(query: { error: unknown; data: boolean | undefined }) {
  return !query.error && !!query.data;
}

function useWorkspaceNavigation(
  userId: string,
  organizationId: string | null | undefined,
  hasWorkspaceAccess: boolean,
) {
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
  const attention = useDesktopAttention(userId, organizationId ?? null);
  useAccountTimeZone(userId, attention?.timeZone);
  const apps = useOrganizationApps();
  const calendarIssue = useQuery({
    ...calendarSettingsOptions(organizationId ?? ""),
    enabled: hasWorkspaceAccess && apps.enabled("calendar"),
    select: (settings) => calendarHealth(settings, false) !== null,
  });
  const agentsNeedYou = showBadge(needsYou);
  const inboxZero = useInfiniteQuery({
    ...inboxZeroOptions(organizationId ?? ""),
    enabled: hasWorkspaceAccess,
    select: (data) => (data.pages[0]?.total ?? 0) > 0,
  });
  const badges: Partial<Record<WorkspaceAppId, AppBadge>> = {
    messages: {
      unread: showBadge(unreadMessages),
      unreadLabel: "unread messages",
    },
    agents: { unread: agentsNeedYou, unreadLabel: "needs you", dotTone: "warning" },
    calendar: {
      unread: showBadge(calendarIssue),
      unreadLabel: "sync needs attention",
      dotTone: "warning",
    },
  };
  const visibleApps = workspaceApps.filter(({ id }) => !isOptionalApp(id) || apps.enabled(id));
  const organizations = attention?.organizations ?? [];
  const focusCount = organizations.find((row) => row.organizationId === organizationId)?.count ?? 0;
  const inboxBadge: AppBadge = {
    unread: hasWorkspaceAccess && (focusCount > 0 || showBadge(inboxZero)),
    unreadLabel: agentsNeedYou ? "needs your action" : "needs your attention",
    dotTone: agentsNeedYou ? "warning" : "primary",
  };
  return { visibleApps, badges, inboxBadge, organizations };
}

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
  const organization = useWorkspaceOrganization(organizationId);
  const accessDenied = isAccessFailure(organization.error);
  const hasWorkspaceAccess = !!organizationId && !accessDenied;
  const actorId = organization.data?.actorId;
  const presence = useActorPresence(actorId ? [actorId] : [], "self");
  useAgentWorkBridgeSync(userId, organizationId);
  useAppShortcuts();
  const { visibleApps, badges, inboxBadge, organizations } = useWorkspaceNavigation(
    userId,
    organizationId,
    hasWorkspaceAccess,
  );
  const realtimeContainerRef = useContext(RealtimeContainerContext);
  const [noticeLayer, setNoticeLayer] = useState<HTMLDivElement | null>(null);
  const [agentPresence, setAgentPresence] = useState<readonly HeaderAgentActivity[]>([]);
  const desktop = useMinWidth("md");
  const WorkspaceNav = desktop ? DesktopWorkspaceNav : MobileWorkspaceNav;
  const otherWorkspaceCount = organizations.reduce(
    (sum, row) => (row.organizationId === organizationId ? sum : sum + row.count),
    0,
  );
  useEffect(() => setBrowserChromeSurface(desktop ? "background" : "surface"), [desktop]);
  const [chatPosition] = useState(createChatPositions);
  const [workspace, setWorkspace] = useState<HTMLElement | null>(null);
  const [desktopActivity, setDesktopActivity] = useState<HTMLElement | null>(null);
  const browserDesktop = desktop && !windowBridge();
  const [conversation, setConversation] = useState<HTMLDivElement | null>(null);
  const [thread, setThread] = useState<HTMLDivElement | null>(null);
  if (isBillingRequired(organization.error)) return <Navigate to="/billing-locked" replace />;
  const switcher = organizationId ? (
    <OrganizationSwitcher
      userId={userId}
      organizationId={organizationId}
      attention={organizations}
      otherWorkspaceCount={otherWorkspaceCount}
    />
  ) : (
    <Link to="/organizations" aria-label="Workspaces">
      OS
    </Link>
  );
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
                <WorkspaceNav
                  apps={visibleApps}
                  badges={badges}
                  inboxBadge={inboxBadge}
                  otherWorkspaceCount={otherWorkspaceCount}
                  switcher={switcher}
                  userMenu={userMenu}
                  searchable={hasWorkspaceAccess}
                />
                <div
                  ref={realtimeContainerRef}
                  data-workspace-surface
                  className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface pt-safe-0 md:rounded-tl-2xl"
                >
                  {!desktop && <MobileWorkspaceHeader activityRef={setWorkspace} />}
                  <FloatingNoticeContext value={noticeLayer}>
                    {hasWorkspaceAccess && (
                      <WorkspaceTools
                        key={`tools:${organizationId}`}
                        organizationId={organizationId}
                        userId={userId}
                      />
                    )}
                    {organizationId && <MeetingRingInbox organizationId={organizationId} />}
                    {hasWorkspaceAccess && (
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
                              search:
                                !desktop && hasWorkspaceAccess ? <MobileWorkspaceSearch /> : null,
                              switcher: desktop ? null : switcher,
                            }}
                          >
                            {!accessDenied && children}
                          </MobileWorkspaceControls>
                        </MobileActivityTargets>
                      </MobileChatPosition>
                      <WorkspaceSheetLayer />
                      <FloatingNoticeLayer ref={setNoticeLayer} />
                    </div>
                    {hasWorkspaceAccess && (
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
  const accessDenied = isAccessFailure(summary.error);
  const count = accessDenied ? 0 : summary.data?.count;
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
  return accessDenied ? undefined : summary.data;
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
