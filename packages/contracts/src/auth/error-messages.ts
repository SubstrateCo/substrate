/** A refused Better Auth request as its client reports it. */
export type AuthFailureInput = { message?: string; code?: string; status?: number };

const messages = new Map([
  ["INVALID_EMAIL_OR_PASSWORD", "Invalid email or password."],
  ["USER_ALREADY_EXISTS", "An account with this email already exists."],
  ["USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", "An account with this email already exists."],
  ["ORGANIZATION_ALREADY_EXISTS", "This workspace slug is already taken."],
  ["ORGANIZATION_SLUG_ALREADY_TAKEN", "This workspace slug is already taken."],
  [
    "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
    "An invitation has already been sent to this email. You can resend it below.",
  ],
  [
    "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION",
    "This person is already a member of this workspace.",
  ],
  ["EMAIL_NOT_VERIFIED", "Verify your email to continue."],
  ["INVALID_TOKEN", "This link is invalid or expired. Request a new link."],
  ["TOKEN_EXPIRED", "This link is invalid or expired. Request a new link."],
]);

/** The words a person sees for a Better Auth error code, or undefined for an unknown code. */
export function authErrorMessage(code: string | undefined): string | undefined {
  return code ? messages.get(code) : undefined;
}

const invitationUnavailableCodes = new Set([
  "INVITATION_NOT_FOUND",
  "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION",
]);

/** Whether an invitation read failed because the invitation is gone or for someone else. */
export function isInvitationUnavailableCode(code: string | undefined): boolean {
  return code !== undefined && invitationUnavailableCodes.has(code);
}
