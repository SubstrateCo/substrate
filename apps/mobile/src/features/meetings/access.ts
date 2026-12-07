import { ApiError } from "@substrate/contracts/http-result";
import { serviceErrorKind } from "@substrate/contracts/result";

/** The server refused this person: the call or the channel is no longer theirs. */
export function isMeetingAccessFailure(error: Error | null | undefined): boolean {
  return error instanceof ApiError && serviceErrorKind(error.code) === "access";
}
