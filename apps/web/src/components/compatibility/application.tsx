import {
  apiProtocol,
  compatibilityPolicySchema,
  supportsApiProtocol,
} from "@substrate/contracts/compatibility";

import { RouterProvider } from "@tanstack/react-router";

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

import { CompatibilityGate, DraftUpdateConsent } from "./compatibility-gate";
import { compatibility } from "@/api/compatibility/client";
import { ShortcutsProvider } from "@/components/shortcuts/shortcuts-provider";
import { isDesktop, windowBridge } from "@/lib/desktop/bridges";
import { desktopSafetyBridges } from "@/lib/desktop/safety-bridges";
import { dismissPhoneOverlay } from "@/lib/navigation/phone-overlay";
import { confirmDiscardDrafts } from "@/lib/navigation/unsaved-drafts";
import { checkBrowserUpdate } from "@/lib/push/register";
import { createAppQueryClient, getRouter } from "@/router";

export function Application({
  queryClient,
}: {
  queryClient: ReturnType<typeof createAppQueryClient>;
}) {
  const state = useSyncExternalStore(compatibility.subscribe, compatibility.getSnapshot);
  const [router] = useState(() => getRouter(queryClient));
  const [desktop] = useState(desktopSafetyBridges);
  // Register on the mounted router before route-level draft guards.
  useLayoutEffect(() => {
    if (isDesktop())
      return windowBridge()?.onNavigate((href) => {
        void router.navigate({ href }).catch(console.error);
      });
    return router.history.block({
      blockerFn: ({ action }) => action === "BACK" && dismissPhoneOverlay(),
      enableBeforeUnload: false,
    });
  }, [router]);
  useEffect(() => {
    const check = () => {
      void compatibility.check();
      if (!isDesktop()) void checkBrowserUpdate().catch(() => {});
    };
    const visible = () => {
      if (document.visibilityState === "visible") check();
    };
    const workerMessage = (event: MessageEvent) => {
      if (event.data?.type !== "CLIENT_INCOMPATIBLE") return;
      const parsed = compatibilityPolicySchema.safeParse(event.data.policy);
      if (parsed.success && !supportsApiProtocol(parsed.data, apiProtocol))
        compatibility.block(parsed.data);
    };
    const stopNative =
      desktop.status === "ready"
        ? desktop.compatibility.onChange((native) => {
            if (native.status === "blocked") compatibility.acceptNativeBlock(native.policy);
          })
        : undefined;
    const stopPrepare =
      desktop.status === "ready" ? desktop.prepare(() => confirmDiscardDrafts()) : undefined;
    const worker = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
    if (!isDesktop()) void checkBrowserUpdate().catch(() => {});
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", visible);
    worker?.addEventListener("message", workerMessage);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", visible);
      worker?.removeEventListener("message", workerMessage);
      stopNative?.();
      stopPrepare?.();
    };
  }, [desktop]);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (state.status === "incompatible")
      navigator.serviceWorker.controller?.postMessage({
        type: "CLIENT_INCOMPATIBLE",
        policy: state.policy,
      });
    else if (state.status === "compatible")
      navigator.serviceWorker.controller?.postMessage({
        type: "COMPATIBILITY_CONFIRMED",
        policy: state.policy,
      });
  }, [state]);
  return (
    <>
      <CompatibilityGate desktopUnavailable={desktop.status === "unavailable"}>
        <ShortcutsProvider>
          {desktop.status !== "unavailable" && <RouterProvider router={router} />}
        </ShortcutsProvider>
      </CompatibilityGate>
      <DraftUpdateConsent />
    </>
  );
}
