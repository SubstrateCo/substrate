import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useRef } from "react";

import { workspaceRequests } from "./requests";
import { timeZoneToSave } from "./time-zone";
import { queryKeys, type QueryScope } from "@/queries/keys";
import { attentionOptions } from "@/queries/workspace/options";

/**
 * Stores this device's time zone on the account once it differs, so attention counts what is due
 * today on the person's own day. The stored zone comes with the attention summary, so no settings
 * read is needed.
 */
export function useAccountTimeZone(scope: QueryScope) {
  const client = useQueryClient();
  const stored = useQuery({ ...attentionOptions(scope), select: (summary) => summary.timeZone });
  const sent = useRef<string>(undefined);
  const { mutate } = useMutation({
    mutationFn: workspaceRequests.saveTimeZone,
    onSuccess: (preferences) => {
      client.setQueryData(queryKeys.notificationPreferences(scope.userId), preferences);
      void client.invalidateQueries({ queryKey: queryKeys.attention(scope.userId) });
    },
  });
  const timeZone = stored.data;
  useEffect(() => {
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZoneToSave(timeZone, device, sent.current)) return;
    sent.current = device;
    mutate(device);
  }, [mutate, timeZone]);
}
