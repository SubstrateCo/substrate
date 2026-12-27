import { useEffect } from "react";

import { isDesktop } from "@/lib/desktop/bridges";
import { syncPush } from "@/lib/push/browser";

/** Keeps this browser's push subscription saved for the signed-in account and session. */
export function usePushSync(userId: string, sessionId: string) {
  useEffect(() => {
    if (isDesktop()) return;
    void syncPush(userId, sessionId).catch(() => {
      console.warn("Could not sync the push subscription.");
    });
  }, [userId, sessionId]);
}
