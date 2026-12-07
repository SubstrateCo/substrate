import { decodeSignedRequest } from "@substrate/contracts/external-assistants";

/** What an owner with an unverified email must do before an assistant's app can connect. */
export const verifyThenConnect = "Verify your email, then connect again.";

/** Why a sign-in for an assistant's app stops on the sign-in page, in words for the owner. */
export const oauthNotices = {
  // The verification link leads into Substrate, not back to the app, so the app starts again.
  verify: verifyThenConnect,
  // The provider did not continue: the signed request expired or was not accepted.
  expired: "This sign-in link has expired. Start again from your assistant's app.",
} as const;

/**
 * What the sign-in page does after a sign-in that an assistant's app started (`oauthQuery`): go
 * on to the provider's next page (consent), or stop with a notice. Never the workspace or
 * onboarding. Undefined for an ordinary sign-in.
 */
export function oauthSignInStep(
  result: { verificationRequired: boolean; continueTo?: string },
  oauthQuery: string | undefined,
):
  | { next: "continue"; url: string }
  | { next: "stop"; notice: keyof typeof oauthNotices }
  | undefined {
  if (!oauthQuery) return undefined;
  if (result.verificationRequired) return { next: "stop", notice: "verify" };
  if (result.continueTo) return { next: "continue", url: result.continueTo };
  return { next: "stop", notice: "expired" };
}

/**
 * The authorization request the OAuth provider signed, from the page's `oauth` search parameter:
 * the raw query string, byte for byte as the provider built it. The API's sign-in and consent
 * pages put it there (`oauth-pages.ts` in the server), so the router only ever sees one opaque
 * string. Undefined on any other page. The server verifies the signature; this only reads it.
 */
export const signedRequest = (oauth: string | undefined) => decodeSignedRequest(oauth);
