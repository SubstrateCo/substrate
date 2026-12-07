import { ApiError } from "../results/http-result.ts";

export function isCalendarAccessRequired(error: Error | null | undefined) {
  return error instanceof ApiError && error.reason === "CALENDAR_ACCESS_REQUIRED";
}
