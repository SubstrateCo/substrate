import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import type { ReconnectResult } from "./reconnect";

export type CalendarConnectionPhase =
  | "idle"
  | "opening"
  | "browser"
  | "refreshing"
  | ReconnectResult;

export interface CalendarConnectionState {
  phase: CalendarConnectionPhase;
  attempt: number;
}

type Event =
  | { type: "start" | "cancel" }
  | { type: "opened" | "open_failed"; attempt: number }
  | { type: "returned"; outcome: GoogleLinkOutcome }
  | { type: "refreshed"; attempt: number; result: ReconnectResult }
  | { type: "observed"; result: ReconnectResult };

export function initialCalendarConnection(): CalendarConnectionState {
  return { phase: "idle", attempt: 0 };
}

export function calendarConnectionTransition(
  state: CalendarConnectionState,
  event: Event,
): CalendarConnectionState {
  switch (event.type) {
    case "start":
      return { phase: "opening", attempt: state.attempt + 1 };
    case "cancel":
      return { phase: "idle", attempt: state.attempt + 1 };
    case "returned":
      return {
        phase: event.outcome === "connected" ? "refreshing" : "failed",
        attempt: state.attempt + 1,
      };
    case "opened":
    case "open_failed":
      if (state.phase !== "opening" || event.attempt !== state.attempt) return state;
      return { ...state, phase: event.type === "opened" ? "browser" : "failed" };
    case "refreshed":
      if (state.phase !== "refreshing" || event.attempt !== state.attempt) return state;
      return { ...state, phase: event.result };
    case "observed":
      if (state.phase !== "checking") return state;
      return { ...state, phase: event.result };
  }
}
