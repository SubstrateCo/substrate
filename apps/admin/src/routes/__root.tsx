import type { QueryClient } from "@tanstack/react-query";
import { Outlet, createRootRouteWithContext } from "@tanstack/react-router";

import { AdminAccess } from "@/components/auth/admin-access";
import { ContentNotice } from "@/components/feedback/content-notice";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <AdminAccess>
      <Outlet />
    </AdminAccess>
  ),
  notFoundComponent: () => <ContentNotice title="Page not found" />,
  errorComponent: () => (
    <ContentNotice
      title="Couldn't open this page"
      description="Reload the page to try again."
      tone="error"
    />
  ),
});
