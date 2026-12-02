import { createFileRoute, Outlet } from "@tanstack/react-router";

import { HarnessAuthUpdates } from "@/components/agents/sign-in/harness-auth-updates";
import { DesktopUpdateNotice } from "@/components/desktop-updates/desktop-update-notice";
import { InstallAppNotice } from "@/components/pwa/install-app-notice";
import { RealtimeConnection } from "@/components/realtime/realtime-connection";
import { usePushSync } from "@/hooks/use-push-sync";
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
  usePushSync(session.user.id);
  return (
    <RealtimeConnection
      userId={session.user.id}
      organizationId={session.session.activeOrganizationId ?? null}
    >
      <DesktopUpdateNotice />
      <HarnessAuthUpdates
        userId={session.user.id}
        organizationId={session.session.activeOrganizationId ?? null}
      />
      <InstallAppNotice />
      <Outlet />
    </RealtimeConnection>
  );
}
