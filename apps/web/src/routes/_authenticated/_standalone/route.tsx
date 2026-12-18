import { createFileRoute, Outlet } from "@tanstack/react-router";

import { NonWorkspaceLayout } from "@/components/theme/non-workspace-layout";
import { AppWindowShell } from "@/routes/-app-window-shell";

export const Route = createFileRoute("/_authenticated/_standalone")({
  component: StandaloneLayout,
});

function StandaloneLayout() {
  const { session } = Route.useRouteContext();
  return (
    <AppWindowShell session={session}>
      <NonWorkspaceLayout>
        <Outlet />
      </NonWorkspaceLayout>
    </AppWindowShell>
  );
}
