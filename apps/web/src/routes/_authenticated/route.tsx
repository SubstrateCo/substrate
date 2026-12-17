import { createFileRoute, Outlet, useLocation } from "@tanstack/react-router";

import { HarnessAuthUpdates } from "@/components/agents/sign-in/harness-auth-updates";
import { DesktopUpdateNotice } from "@/components/desktop-updates/desktop-updates";
import { MeetingWorkspaceProvider } from "@/components/meetings/meeting-workspace-provider";
import { useMeetingWindowRoute } from "@/components/meetings/window/use-meeting-window-route";
import { EnableNotificationsPrompt } from "@/components/pwa/enable-notifications-prompt";
import { InstallAppNotice } from "@/components/pwa/install-app-notice";
import { RealtimeConnection } from "@/components/realtime/realtime-connection";
import { usePushSync } from "@/hooks/browser/use-push-sync";
import { requireVerifiedSession } from "@/route-guards/auth";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  component: AuthenticatedLayout,
  beforeLoad: async ({
    context,
    location,
  }): Promise<{
    session: Awaited<ReturnType<typeof requireVerifiedSession>>;
  }> => ({
    session: await requireVerifiedSession(context.queryClient, location.href),
  }),
});

function AuthenticatedLayout() {
  const { session } = Route.useRouteContext();
  const meetingWindow = useMeetingWindowRoute();
  const billingLocked = useLocation({
    select: (location) => location.pathname === "/billing-locked",
  });
  usePushSync(session.user.id, session.session.id);
  return (
    <RealtimeConnection
      userId={session.user.id}
      organizationId={billingLocked ? null : (session.session.activeOrganizationId ?? null)}
      relayed={meetingWindow}
    >
      {!meetingWindow && (
        <>
          <DesktopUpdateNotice />
          <HarnessAuthUpdates
            userId={session.user.id}
            organizationId={session.session.activeOrganizationId ?? null}
          />
          <InstallAppNotice />
          <EnableNotificationsPrompt key={session.user.id} userId={session.user.id} />
        </>
      )}
      {meetingWindow ? (
        <Outlet />
      ) : (
        <MeetingWorkspaceProvider key={session.user.id} userId={session.user.id}>
          <Outlet />
        </MeetingWorkspaceProvider>
      )}
    </RealtimeConnection>
  );
}
