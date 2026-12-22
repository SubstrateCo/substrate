import { ApiError, NetworkError } from "@substrate/contracts/http-result";
import { meetingDiagnosticPrefix, type MeetingDiagnostic } from "@substrate/contracts/meetings";

export function meetingDiagnosticFailure(
  error: Error,
): Pick<MeetingDiagnostic, "failure" | "status"> {
  if (error instanceof ApiError) return { failure: "api", status: error.status };
  if (error instanceof NetworkError) return { failure: "network" };
  return { failure: "unknown" };
}

export function logMeeting(
  event: MeetingDiagnostic["event"],
  fields: Omit<MeetingDiagnostic, "event" | "focused" | "visibility"> = {},
) {
  console.info(
    meetingDiagnosticPrefix +
      JSON.stringify({
        event,
        ...fields,
        focused: document.hasFocus(),
        visibility: document.visibilityState,
      }),
  );
}
