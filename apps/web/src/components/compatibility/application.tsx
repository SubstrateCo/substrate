import {
  apiProtocol,
  compatibilityPolicySchema,
  supportsApiProtocol,
} from "@substrate/contracts/compatibility";

import { RouterProvider } from "@tanstack/react-router";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { CompatibilityGate, DraftUpdateConsent } from "./compatibility-gate";
import { compatibility } from "@/api/compatibility/client";
import { ShortcutsProvider } from "@/components/shortcuts/shortcuts-provider";
import { isDesktop } from "@/lib/desktop/auth";
import { compatibilityBridge, updatesBridge } from "@/lib/desktop/bridges";
import { confirmDiscardDrafts } from "@/lib/navigation/unsaved-drafts";
import { checkBrowserUpdate } from "@/lib/push/register";
import { createAppQueryClient, getRouter } from "@/router";

export function Application({
  queryClient,
}: {
  queryClient: ReturnType<typeof createAppQueryClient>;
}) {
  const state = useSyncExternalStore(compatibility.subscribe, compatibility.getSnapshot);
  const [router, setRouter] = useState<ReturnType<typeof getRouter>>();
  const routerRef = useRef<ReturnType<typeof getRouter> | undefined>(undefined);
  useEffect(() => {
    if (
      state.status === "compatible" &&
      !routerRef.current &&
      compatibility.getSnapshot().status === "compatible"
    ) {
      routerRef.current = getRouter(queryClient);
      setRouter(routerRef.current);
    }
  }, [state.status, queryClient]);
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
    const stopNative = compatibilityBridge()?.onChange((native) => {
      if (native.status === "blocked") compatibility.acceptNativeBlock(native.policy);
    });
    const stopPrepare = updatesBridge()?.onPrepare?.(() => confirmDiscardDrafts());
    const worker = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
    check();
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
  }, []);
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
      <CompatibilityGate>
        {router && (
          <ShortcutsProvider>
            <RouterProvider router={router} />
          </ShortcutsProvider>
        )}
      </CompatibilityGate>
      <DraftUpdateConsent />
    </>
  );
}
