import { useQueryClient } from "@tanstack/react-query";

import { useEffect } from "react";

import { harnessBridge } from "@/lib/desktop/bridges";
import { useDeviceRuntime } from "@/queries/device/hooks";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export function HarnessAuthUpdates({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string | null;
}) {
  const client = useQueryClient();
  const { localDeviceId } = useDeviceRuntime();
  useEffect(() => {
    const bridge = harnessBridge();
    if (!bridge) return;
    const auth = bridge.onAuthChange((change) => {
      if (change.organizationId !== organizationId) return;
      void client.resetQueries({
        queryKey: queryKeys.harnessQuota(userId, organizationId, change.harness),
      });
      void invalidateTargets(client, [
        {
          queryKey: queryKeys
            .harnessModels(
              userId,
              organizationId,
              change.harness,
              undefined,
              localDeviceId ?? "legacy-desktop",
            )
            .slice(0, -1),
        },
      ]);
    });
    const status = bridge.onStatusChange((change) => {
      if (change.organizationId !== organizationId) return;
      void invalidateTargets(client, [
        {
          queryKey: queryKeys.harnessStatus(
            userId,
            organizationId,
            localDeviceId ?? "legacy-desktop",
          ),
        },
      ]);
    });
    return () => {
      auth();
      status();
    };
  }, [client, userId, organizationId, localDeviceId]);
  return null;
}
