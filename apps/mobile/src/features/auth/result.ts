import { authErrorMessage, type AuthFailureInput } from "@substrate/contracts/auth/error-messages";

/** A refused Better Auth request, with the words a person sees for its code. */
export class AuthFailure extends Error {
  readonly code?: string;
  readonly status?: number;
  readonly userMessage?: string;

  constructor(error: AuthFailureInput) {
    super(error.message || "The authentication request failed.");
    this.name = "AuthFailure";
    this.code = error.code;
    this.status = error.status;
    this.userMessage = authErrorMessage(error.code);
  }
}

export function authResult<T>(result: { data: T; error: AuthFailureInput | null }): NonNullable<T> {
  if (result.error) throw new AuthFailure(result.error);
  if (result.data == null) throw new Error("The server returned no data. Try again.");
  return result.data;
}

/** Throws the request's failure, for calls whose data the caller does not need. */
export function authChecked(result: { error: AuthFailureInput | null }) {
  if (result.error) throw new AuthFailure(result.error);
}
