import { useEffect } from "react";

import { isDesktop } from "@/lib/desktop/bridges";
import { syncPush } from "@/lib/push/browser";

/** Keeps this browser's push subscription saved for the signed-in account and session. */
export function usePushSync(userId: string, sessionId: string) {
  useEffect(() => {
    if (isDesktop()) return;
    const controller = new AbortController();
    void syncPush(userId, sessionId, { signal: controller.signal }).catch(() => {
      if (!controller.signal.aborted) console.warn("Could not sync the push subscription.");
    });
    return () => controller.abort();
  }, [userId, sessionId]);
}
