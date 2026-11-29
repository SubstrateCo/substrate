import { useEffect } from "react";

import { isDesktop } from "@/lib/desktop/auth";
import { syncPush } from "@/lib/push/browser";

/** Keeps this browser's push subscription saved for the signed-in account. */
export function usePushSync(userId: string) {
  useEffect(() => {
    if (!isDesktop()) syncPush(userId).catch(() => {});
  }, [userId]);
}
