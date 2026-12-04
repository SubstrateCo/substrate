import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";
import { PageLoading } from "@/components/feedback/states/page-loading";
import { trackPanelHistory } from "@/lib/navigation/panel-history";
import { createRefreshErrorCache } from "@/queries/refresh-error-cache";

export function getRouter() {
  const queryClient = new QueryClient({
    queryCache: createRefreshErrorCache(),
    defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPendingComponent: PageLoading,
  });
  trackPanelHistory(router.history);
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
