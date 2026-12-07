import { useMutation } from "@tanstack/react-query";

import { useEffect } from "react";

import { recordRequests } from "./requests";

/**
 * Reads the viewer's alerts about a record once it opens, as the web record sheets do. It is quiet:
 * the server's realtime hint refreshes the notification queries.
 */
export function useReadRecordNotifications(
  organizationId: string,
  entityId: string,
  opened = true,
) {
  const { mutate } = useMutation({ mutationFn: recordRequests.markEntityRead, retry: false });
  useEffect(() => {
    if (opened) mutate({ organizationId, entityId });
  }, [opened, organizationId, entityId, mutate]);
}
