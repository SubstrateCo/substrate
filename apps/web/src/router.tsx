import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";
import { compatibility } from "@/api/compatibility/client";
import { createCompatibilityLoader } from "@/api/compatibility/route";
import { PageLoading } from "@/components/feedback/states/page-loading";
import { mobileNavigationTypes } from "@/lib/navigation/mobile-navigation";
import { trackPanelHistory } from "@/lib/navigation/panel-history";
import { AppQueryClient, queryDefaults } from "@/queries/defaults";
import { createMutationErrorCache, createRefreshErrorCache } from "@/queries/refresh-error-cache";

export function createAppQueryClient() {
  return new AppQueryClient({
    queryCache: createRefreshErrorCache(),
    mutationCache: createMutationErrorCache(),
    defaultOptions: { queries: queryDefaults },
  });
}

export function getRouter(queryClient = createAppQueryClient()) {
  const router = createRouter({
    routeTree,
    context: { queryClient, loadCompatibility: createCompatibilityLoader(compatibility) },
    scrollRestoration: true,
    defaultPreload: false,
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
