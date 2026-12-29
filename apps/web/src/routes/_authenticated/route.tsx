import { createFileRoute, Outlet } from "@tanstack/react-router";

import { getDeviceRuntime, setDeviceIdentity } from "@/api/device/runtime";
import { DeviceSessionSync } from "@/components/devices/device-session-sync";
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
  }> => {
    const session = await requireVerifiedSession(context.queryClient, location.href);
    const previousUser = getDeviceRuntime().userId;
    if (previousUser && previousUser !== session.user.id) {
      await context.queryClient.cancelQueries();
      context.queryClient.clear();
    }
    setDeviceIdentity(session.user.id, session.session.activeOrganizationId ?? "");
    return { session };
  },
});

function AuthenticatedLayout() {
  const { session } = Route.useRouteContext();
  usePushSync(session.user.id, session.session.id);
  return (
    <>
      <DeviceSessionSync
        userId={session.user.id}
        organizationId={session.session.activeOrganizationId ?? ""}
      />
      <Outlet />
    </>
  );
}
