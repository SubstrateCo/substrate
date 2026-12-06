import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";
import { PageLoading } from "@/components/feedback/states/page-loading";
import { mobileNavigationTypes } from "@/lib/navigation/mobile-navigation";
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
    defaultViewTransition:
      typeof window !== "undefined" &&
      window.CSS.supports("selector(:active-view-transition-type(mobile-forward))")
        ? {
            types: ({ fromLocation, toLocation }) =>
              window.matchMedia("(max-width: 767px) and (prefers-reduced-motion: no-preference)")
                .matches
                ? mobileNavigationTypes(fromLocation, toLocation)
                : false,
          }
        : false,
  });
  trackPanelHistory(router.history);
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
