export type AuthMode = "login" | "signup" | "verify" | "forgot" | "reset";

/** What an auth screen keeps when it links to another: the email, and where to go after. */
export type AuthContinuation = {
  email?: string;
  /** A workspace route or `/organizations`, checked by `authDestination`. */
  destination?: string;
  invitationId?: string;
};
