import {
  authErrorMessage,
  isInvitationUnavailableCode,
  type AuthFailureInput,
} from "@substrate/contracts/auth/error-messages";

const accessFailureCodes = new Set([
  "FORBIDDEN",
  "UNAUTHORIZED",
  "UNAUTHENTICATED",
  "WORKSPACE_CHANGED",
  "EMAIL_NOT_VERIFIED",
  "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION",
  "ORGANIZATION_NOT_FOUND",
  "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION",
  "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION",
]);

export function isAuthAccessFailure(error: AuthError): boolean {
  return error.code !== undefined && accessFailureCodes.has(error.code);
}

export function isAuthInvitationUnavailable(error: AuthError): boolean {
  return isInvitationUnavailableCode(error.code);
}

export class AuthError extends Error {
  public readonly code?: string;
  public readonly status?: number;
  public readonly userMessage?: string;

  constructor(error: AuthFailureInput) {
    super(error.message || "The authentication request failed.");
    this.name = "AuthError";
    this.code = error.code;
    this.status = error.status;
    this.userMessage = authErrorMessage(error.code);
  }
}

export function authError(error: AuthFailureInput): AuthError {
  return new AuthError(error);
}

export function isInvitationEmailFailure(error: Error): boolean {
  return error instanceof AuthError && error.code === "INVITATION_EMAIL_FAILED";
}
