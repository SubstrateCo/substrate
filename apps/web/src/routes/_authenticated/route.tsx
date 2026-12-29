import { createFileRoute, Outlet } from "@tanstack/react-router";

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
  usePushSync(session.user.id, session.session.id);
  return <Outlet />;
}
