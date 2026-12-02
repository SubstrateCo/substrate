import { useQueryClient } from "@tanstack/react-query";

import { useEffect } from "react";

import { harnessBridge } from "@/lib/desktop/bridges";
import { queryKeys } from "@/queries/keys";

export function HarnessAuthUpdates({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string | null;
}) {
  const client = useQueryClient();
  useEffect(() => {
    return harnessBridge()?.onAuthChange((change) => {
      if (change.organizationId !== organizationId) return;
      void client.invalidateQueries({
        queryKey: queryKeys.harnessModels(userId, organizationId, change.harness).slice(0, -1),
      });
    });
  }, [client, userId, organizationId]);
  return null;
}
