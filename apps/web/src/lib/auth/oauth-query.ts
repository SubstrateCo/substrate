import {
  decodeSignedRequest,
  type ExternalAssistantRequestStatus,
} from "@substrate/contracts/external-assistants";

import { z } from "zod";

/** What an owner with an unverified email must do before an assistant's app can connect. */
export const verifyThenConnect = "Verify your email, then connect again.";
/** A connection request the provider no longer accepts: tampered, or past its time. */
export const invalidRequestNotice =
  "This connection link is invalid or has expired. Go back to the assistant and connect again.";
/** The line above the sign-in form while the connection request is valid. */
export const connectingLine = "Sign in to continue connecting an assistant.";

type SignedRequestStatus = ExternalAssistantRequestStatus["status"];

/** An assistant's connection request on the sign-in page, with the server's check of it. */
export type ConnectionRequest = {
  request: string;
  status: "checking" | SignedRequestStatus;
};

/**
 * How the sign-in page treats a connection request: while it is valid, the page says so and sends
 * it with the sign-in; once refused, the page says to connect again and signs in normally. While
 * the check runs, the form waits, so it never sends a request it has not checked.
 */
export function connectionSignIn(connection: ConnectionRequest | undefined) {
  const valid = connection?.status === "valid";
  const refused = !!connection && connection.status !== "valid" && connection.status !== "checking";
  return {
    line: valid ? connectingLine : undefined,
    notice: refused ? invalidRequestNotice : undefined,
    send: valid ? connection.request : undefined,
    checking: connection?.status === "checking",
  };
}

/** A request that an Allow or Cancel already decided: Back after Allow, or a second tab. */
export const usedRequestNotice =
  "This connection request was already used or has expired. Go back to the assistant and connect again.";

/**
 * What the consent page shows, in this order: the request's own check comes first, signed in or
 * not, so a dead link never asks anyone to sign in. Only a valid request leads to sign-in, and
 * only a signed-in user to the consent context, which needs the session on the server too.
 */
export function consentPageStep(input: {
  status: "checking" | SignedRequestStatus;
  session: "pending" | "signed-out" | "signed-in";
}): "loading" | "dead" | "used" | "sign-in" | "consent" {
  if (input.status === "checking") return "loading";
  if (input.status === "used") return "used";
  if (input.status !== "valid") return "dead";
  if (input.session === "pending") return "loading";
  return input.session === "signed-in" ? "consent" : "sign-in";
}

/** Why a sign-in for an assistant's app does not go on to consent, in words for the owner. */
export const oauthNotices = {
  // The verification link leads into Substrate, not back to the app, so the app starts again.
  verify: verifyThenConnect,
  invalid: invalidRequestNotice,
} as const;

/**
 * Whether a sign-in failed only because the provider refused the signed request: its before-hook
 * answers `400 { error: "invalid_signature" }` for a tampered or expired request alike. Wrong
 * credentials fail with their own codes.
 */
const refusedRequest = z.object({ error: z.literal("invalid_signature") });
/** A sign-in call's failure; the provider puts its own OAuth error code in `error`. */
export type SignInFailure = { status?: number; code?: string; error?: string } | null;
const isRefusedRequest = (failure: SignInFailure) => refusedRequest.safeParse(failure).success;

/**
 * Signs in with the connection request, and when the provider refuses only the request (it
 * expired while the page was open), once more without it: correct credentials always sign in.
 */
export async function signInWithRequest<T extends { error: SignInFailure }>(
  signIn: (oauthQuery: string | undefined) => Promise<T>,
  oauthQuery: string | undefined,
): Promise<{ result: T; requestRefused: boolean }> {
  const result = await signIn(oauthQuery);
  if (!oauthQuery || !isRefusedRequest(result.error)) return { result, requestRefused: false };
  return { result: await signIn(undefined), requestRefused: true };
}

/**
 * What the sign-in page does after a sign-in that carried a connection request (`oauthQuery`):
 * go on to the provider's next page (consent); stop to ask for email verification; or, when the
 * request was refused, go into the app as after any sign-in and say to connect again. Undefined
 * for an ordinary sign-in.
 */
export function oauthSignInStep(
  result: { verificationRequired: boolean; continueTo?: string; requestRefused?: boolean },
  oauthQuery: string | undefined,
):
  | { next: "continue"; url: string }
  | { next: "stop"; notice: "verify" }
  | { next: "app"; notice: "invalid" }
  | undefined {
  if (!oauthQuery) return undefined;
  if (result.verificationRequired) return { next: "stop", notice: "verify" };
  if (!result.requestRefused && result.continueTo)
    return { next: "continue", url: result.continueTo };
  return { next: "app", notice: "invalid" };
}

/**
 * The authorization request the OAuth provider signed, from the page's `oauth` search parameter:
 * the raw query string, byte for byte as the provider built it. The API's sign-in and consent
 * pages put it there (`oauth-pages.ts` in the server), so the router only ever sees one opaque
 * string. Undefined on any other page. The server verifies the signature; this only reads it.
 */
export const signedRequest = (oauth: string | undefined) => decodeSignedRequest(oauth);
