import { needsYouCount } from "@substrate/contracts/agent-work/needs-you";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { WorkspaceSearchProvider } from "@/components/context/search/workspace-search-context";
import { WorkspaceTools } from "@/components/context/search/workspace-tools";
import { DesktopUpdateRail } from "@/components/desktop-updates/desktop-update-rail";
import { MeetingWorkspaceProvider } from "@/components/meetings/meeting-workspace-provider";
import { OrganizationSwitcher } from "@/components/organizations/switcher/organization-switcher";
import { PresenceControls } from "@/components/presence/presence-controls";
import { useActorPresence } from "@/components/presence/use-presence";
import { useAppShortcuts } from "@/components/workspace/apps/use-app-shortcuts";
import { useDesktopAttention } from "@/components/workspace/use-desktop-attention";
import { UserMenu } from "@/components/workspace/user-menu";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import { desktopPlatform } from "@/lib/desktop/bridges";
import { needsYouOptions } from "@/queries/agent-work/server";
import { useAgentWorkBridgeSync } from "@/queries/agent-work/bridge/sync";
import { notificationUnreadOptions } from "@/queries/context/notifications/groups";
import { unreadCountsOptions } from "@/queries/messaging/unread/read-state";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";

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
  const actorId = organization.data?.actorId;
  const presence = useActorPresence(actorId ? [actorId] : [], "self");
  const notifications = useQuery(notificationUnreadOptions(organizationId));
  const unreadMessages = useQuery(unreadCountsOptions(organizationId));
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  useAgentWorkBridgeSync(userId, organizationId);
  useAppShortcuts();
  const attention = useDesktopAttention(userId);
  const showSearch = !!organizationId && !isAccessFailure(organization.error);
  return (
    <MeetingWorkspaceProvider key={userId} userId={userId}>
      <WorkspaceSearchProvider>
        <WorkspaceShell
          organizationId={organizationId}
          unavailable={isAccessFailure(organization.error)}
          hasUnreadNotifications={!notifications.error && notifications.data?.unread}
          hasUnreadMessages={
            !unreadMessages.error && unreadMessages.data?.some((row) => row.unreadCount > 0)
          }
          agentsNeedYou={!needsYou.error && needsYouCount(needsYou.data) > 0}
          workspaceName={organization.data?.name}
          searchable={showSearch && !desktopPlatform()}
          tools={
            showSearch && (
              <WorkspaceTools
                key={organizationId}
                organizationId={organizationId}
                userId={userId}
              />
            )
          }
          switcher={
            organizationId ? (
              <OrganizationSwitcher
                organizationId={organizationId}
                attention={attention?.organizations ?? []}
              />
            ) : (
              <Link to="/organizations" aria-label="Workspaces">
                OS
              </Link>
            )
          }
          userMenu={
            <UserMenu
              name={name}
              image={image}
              showOrganizationSettings={!!organization.data}
              organizationName={organization.data?.name}
              presence={actorId ? (presence[actorId] ?? "unknown") : undefined}
              availability={
                organizationId && organization.data ? (
                  <PresenceControls organizationId={organizationId} />
                ) : undefined
              }
              signOut={<SignOutButton />}
            />
          }
          updateIndicator={<DesktopUpdateRail />}
          error={organization.error}
          onRetry={() => void organization.refetch()}
        >
          {children}
        </WorkspaceShell>
      </WorkspaceSearchProvider>
    </MeetingWorkspaceProvider>
  );
}
