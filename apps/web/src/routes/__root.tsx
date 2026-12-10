import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Link,
  Outlet,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";

import {
  CompatibilityRequiredError,
  type createCompatibilityLoader,
} from "@/api/compatibility/route";
import { CompatibilityRouteRecovery } from "@/components/compatibility/compatibility-route-recovery";
import { ErrorScreen } from "@/components/feedback/states/error-screen";
import { NotFound } from "@/components/feedback/states/not-found";
import { PageLoading } from "@/components/feedback/states/page-loading";

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  loadCompatibility: ReturnType<typeof createCompatibilityLoader>;
}>()({
  beforeLoad: ({ context }) => context.loadCompatibility(),
  component: Outlet,
  pendingComponent: PageLoading,
  pendingMs: 0,
  notFoundComponent: () => <NotFound homeLink={<Link to="/messages">Go to your workspace</Link>} />,
  errorComponent: RootError,
});

function RootError({ error }: ErrorComponentProps) {
  const router = useRouter();
  if (error instanceof CompatibilityRequiredError) return <CompatibilityRouteRecovery />;
  return <ErrorScreen onRetry={() => void router.invalidate()} />;
}
