import type { authClient } from "./client";

type AuthFailure = NonNullable<Awaited<ReturnType<typeof authClient.signIn.email>>["error"]>;

const messages = new Map([
  ["INVALID_EMAIL_OR_PASSWORD", "Invalid email or password."],
  ["INVALID_PASSWORD", "Your current password is incorrect."],
  ["PASSWORD_TOO_SHORT", "Use at least 8 characters for your new password."],
  ["PASSWORD_TOO_LONG", "Use no more than 128 characters for your new password."],
  ["EMAIL_NOT_VERIFIED", "Verify your email to continue."],
  ["INVALID_TOKEN", "This link is invalid or expired. Request a new link."],
  ["TOKEN_EXPIRED", "This link is invalid or expired. Request a new link."],
]);

export class AuthError extends Error {
  public readonly code?: string;
  public readonly status?: number;
  public readonly userMessage?: string;

  constructor(error: AuthFailure) {
    super(error.message || "The authentication request failed.");
    this.name = "AuthError";
    this.code = error.code;
    this.status = error.status;
    this.userMessage = error.code ? messages.get(error.code) : undefined;
  }
}

export function authError(error: AuthFailure): AuthError {
  return new AuthError(error);
}
