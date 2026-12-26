import {
  AuthError,
  isAuthAccessFailure,
  isAuthInvitationUnavailable,
} from "@substrate/contracts/auth/error";
import { ApiError } from "@substrate/contracts/http-result";
import { serviceErrorKind } from "@substrate/contracts/result";

export function isAccessFailure(error: Error | null | undefined): boolean {
  if (!error) return false;
  if (error instanceof ApiError && serviceErrorKind(error.code) === "access") return true;
  if (error instanceof AuthError && isAuthAccessFailure(error)) return true;
  const status = "status" in error ? error.status : undefined;
  return (
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === "FORBIDDEN" ||
    status === "UNAUTHORIZED"
  );
}

/** The workspace is locked until its owner pays: show the locked screen, not the workspace list. */
export function isBillingRequired(error: Error | null | undefined): boolean {
  return error instanceof ApiError && error.code === "BILLING_REQUIRED";
}

export function isInvitationUnavailable(error: Error | null | undefined): boolean {
  return error instanceof AuthError && isAuthInvitationUnavailable(error);
}
