import { useQuery } from "@tanstack/react-query";

import { useEffect } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { attentionBridge } from "@/lib/desktop/bridges";
import { applyAppBadge } from "@/lib/push/app-badge";
import { attentionOptions } from "@/queries/attention";

export function useDesktopAttention(userId: string) {
  const bridge = attentionBridge();
  const summary = useQuery(attentionOptions(userId));
  const count = isAccessFailure(summary.error) ? 0 : summary.data?.count;
  useEffect(() => {
    if (count === undefined) return;
    // The installed web app has no desktop bridge, so it badges its own icon.
    if (bridge) void bridge.set({ userId, count }).catch(() => {});
    else void applyAppBadge(count);
  }, [bridge, userId, count]);
  useEffect(
    () => () => {
      if (bridge) void bridge.set({ userId, count: 0 }).catch(() => {});
      else void applyAppBadge(0);
    },
    [bridge, userId],
  );
  return isAccessFailure(summary.error) ? undefined : summary.data;
}
