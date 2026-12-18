import { useEffect } from "react";

import { isDesktop } from "@/lib/desktop/bridges";
import { syncPush } from "@/lib/push/browser";

/** Keeps this browser's push subscription saved for the signed-in account and session. */
export function usePushSync(userId: string, sessionId: string) {
  useEffect(() => {
    if (!isDesktop()) syncPush(userId, sessionId).catch(() => {});
  }, [userId, sessionId]);
}
