import type { QueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { HarnessAuthUpdates } from "@/components/agents/sign-in/harness-auth-updates";
import { DesktopUpdateNotice } from "@/components/desktop-updates/desktop-updates";
import { DesktopReleaseNotes } from "@/components/desktop-updates/release-notes";
import { MeetingWorkspaceProvider } from "@/components/meetings/meeting-workspace-provider";
import { EnableNotificationsPrompt } from "@/components/pwa/enable-notifications-prompt";
import { InstallAppNotice } from "@/components/pwa/install-app-notice";
import { RealtimeConnection } from "@/components/realtime/realtime-connection";
import { organizationAppsOptions } from "@/queries/organizations/apps/apps";
import type { requireVerifiedSession } from "@/route-guards/auth";
import { requireActiveOrganization } from "@/route-guards/organizations";

type VerifiedSession = Awaited<ReturnType<typeof requireVerifiedSession>>;

export async function loadActiveOrganization(queryClient: QueryClient, session: VerifiedSession) {
  const organizationId = session.session.activeOrganizationId;
  return organizationId
    ? requireActiveOrganization(queryClient, organizationId, { userId: session.user.id })
    : null;
}

export async function preloadOrganizationApps(queryClient: QueryClient, session: VerifiedSession) {
  const organizationId = session.session.activeOrganizationId;
  if (!organizationId) return;
  // A workspace route already seeded them from the current-workspace read.
  await queryClient
    .query({
      ...organizationAppsOptions(organizationId, session.user.id),
      staleTime: "static",
    })
    .catch(() => {
      // The provider keeps the existing unavailable-app error and retry controls.
    });
}

/** Standard authenticated app window shell (all routes except the standalone meeting window). */
export function AppWindowShell({
  session,
  children,
}: {
  session: VerifiedSession;
  children: ReactNode;
}) {
  const billingLocked = useLocation({
    select: (location) => location.pathname === "/billing-locked",
  });
  return (
    <RealtimeConnection
      userId={session.user.id}
      organizationId={billingLocked ? null : (session.session.activeOrganizationId ?? null)}
    >
      <DesktopUpdateNotice />
      <DesktopReleaseNotes />
      <HarnessAuthUpdates
        userId={session.user.id}
        organizationId={session.session.activeOrganizationId ?? null}
      />
      <InstallAppNotice />
      <EnableNotificationsPrompt key={session.user.id} userId={session.user.id} />
      <MeetingWorkspaceProvider key={session.user.id} userId={session.user.id}>
        {children}
      </MeetingWorkspaceProvider>
    </RealtimeConnection>
  );
}
