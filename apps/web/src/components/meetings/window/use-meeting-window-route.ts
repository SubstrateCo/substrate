import { useMatch } from "@tanstack/react-router";

/** True in the meeting window, which shows the call without the workspace frame. */
export function useMeetingWindowRoute() {
  return !!useMatch({ from: "/_authenticated/_frame/_workspace/meeting", shouldThrow: false });
}
