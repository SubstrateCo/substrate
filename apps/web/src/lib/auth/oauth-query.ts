/** What an owner with an unverified email must do before an assistant's app can connect. */
export const verifyThenConnect = "Verify your email, then connect again.";

/**
 * What the sign-in page does after a sign-in that an assistant's app started (`oauthQuery`):
 * go on to the app's authorization, or stop and ask the owner to verify their email first. The
 * verification link leads into Substrate, not back to the app, so the app must start again.
 * Undefined for an ordinary sign-in.
 */
export function oauthSignInStep(
  result: { verificationRequired: boolean; continueTo?: string },
  oauthQuery: string | undefined,
): { continueTo: string } | "verify" | undefined {
  if (!oauthQuery) return undefined;
  if (result.verificationRequired) return "verify";
  return result.continueTo ? { continueTo: result.continueTo } : undefined;
}

/**
 * The authorization request the OAuth provider signed into this page's URL, when it sent the
 * browser here to sign in or to consent: `sig`, the names of the signed parameters (`ba_param`)
 * and those parameters, as the provider's own client plugin reads them. Undefined on any other
 * page. The server verifies the signature; this only finds it.
 */
export function signedOAuthQuery(search: string): string | undefined {
  const params = new URLSearchParams(search);
  const signed = new Set(params.getAll("ba_param"));
  if (!params.has("sig") || !signed.size) return undefined;
  const query = new URLSearchParams();
  for (const [key, value] of params)
    if (key === "sig" || key === "ba_param" || signed.has(key)) query.append(key, value);
  return query.toString();
}
