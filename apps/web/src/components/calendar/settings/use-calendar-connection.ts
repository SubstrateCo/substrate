import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCallback, useEffect, useReducer, useRef } from "react";

import {
  calendarConnectionTransition,
  initialCalendarConnection,
} from "@/lib/calendar/connection-machine";
import { reconnectResult } from "@/lib/calendar/reconnect";
import { startGoogleLink } from "@/lib/integrations/google-link";
import { calendarSettingsOptions } from "@/queries/calendar/options";
import { queryKeys } from "@/queries/keys";

export function useCalendarConnection(organizationId: string, outcome?: GoogleLinkOutcome) {
  const client = useQueryClient();
  const [state, dispatch] = useReducer(
    calendarConnectionTransition,
    undefined,
    initialCalendarConnection,
  );
  // Advance synchronously so retry/cancel also invalidate promises before React renders.
  const current = useRef(state);
  const send = useCallback((event: Parameters<typeof calendarConnectionTransition>[1]) => {
    current.current = calendarConnectionTransition(current.current, event);
    dispatch(event);
    return current.current;
  }, []);
  const awaitingBrowser = state.phase === "browser";
  const query = useQuery({
    ...calendarSettingsOptions(organizationId),
    refetchOnWindowFocus: awaitingBrowser ? "always" : false,
  });
  useEffect(() => {
    if (!outcome) return;
    const returned = send({ type: "returned", outcome });
    let active = true;
    const options = calendarSettingsOptions(organizationId);
    void client
      .invalidateQueries({ queryKey: queryKeys.calendar(organizationId) }, { throwOnError: true })
      .then(
        () => {
          const settings = client.getQueryData(options.queryKey);
          if (active)
            send({
              type: "refreshed",
              attempt: returned.attempt,
              result: settings ? reconnectResult(outcome, settings.accounts) : "failed",
            });
        },
        () => {
          if (active) send({ type: "refreshed", attempt: returned.attempt, result: "failed" });
        },
      );
    return () => {
      active = false;
    };
  }, [client, organizationId, outcome, send]);
  useEffect(() => {
    if (state.phase !== "checking") return;
    if (query.isError) send({ type: "observed", result: "failed" });
    else if (query.data)
      send({ type: "observed", result: reconnectResult("connected", query.data.accounts) });
  }, [query.data, query.isError, state.phase, send]);

  const startLink = useMutation({
    mutationFn: async (_attempt: number) => {
      try {
        await startGoogleLink("calendar");
      } catch {
        throw new Error("Google linking could not be started.");
      }
    },
    retry: false,
    networkMode: "always",
    gcTime: 0,
    onSuccess: (_, attempt) => {
      send({ type: "opened", attempt });
    },
    onError: (_, attempt) => {
      send({ type: "open_failed", attempt });
    },
  });
  return {
    query,
    state,
    start: () => {
      const opening = send({ type: "start" });
      startLink.mutate(opening.attempt);
    },
    cancel: () => {
      send({ type: "cancel" });
    },
  };
}
