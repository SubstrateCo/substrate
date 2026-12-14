import { useRouter } from "@tanstack/react-router";

import { useEffect, useSyncExternalStore } from "react";

import { compatibility } from "@/api/compatibility/client";
import { PageLoading } from "@/components/feedback/states/page-loading";

export function CompatibilityRouteRecovery({
  controller = compatibility,
}: {
  controller?: Pick<typeof compatibility, "subscribe" | "getSnapshot">;
}) {
  const router = useRouter();
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useEffect(() => {
    if (state.status === "compatible") void router.invalidate();
  }, [router, state.status]);
  return <PageLoading />;
}
