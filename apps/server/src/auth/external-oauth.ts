import { externalMcpAssistantId } from "@substrate/contracts/external-assistants";

import { authBasePath } from "./discovery";
import { assistantClaim, mcpScope } from "./external-access";
import type { Auth } from "./server";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { isInsufficientScopeError, verifyBearerToken } from "better-auth/oauth2";
import { z } from "zod";

export type AccessTokenRefusal = "invalid_token" | "insufficient_scope";
/** A verified access token: who it is for, and when it was issued; or why it is refused. */
export type VerifiedAccessToken =
  | { refused: undefined; userId: string; issuedAt: Date }
  | { refused: AccessTokenRefusal };

const claims = z.object({
  sub: z.string().min(1),
  iat: z.number().int().positive(),
  [assistantClaim]: z.string().nullish(),
});
const consentRedirect = z.object({ redirect: z.literal(true), url: z.url() });

/**
 * The OAuth provider's parts that the server's own routes use, bound to one auth instance.
 * Token checks run in this process: the signing keys come from the JWT plugin's own endpoint,
 * called in process, and stay in the verifier's cache (keyed by this gateway) until a token
 * names an unknown key.
 */
export function createExternalOAuthGateway(
  auth: Pick<Auth, "$context" | "api">,
  { apiURL }: { apiURL: string },
) {
  const issuer = `${apiURL}${authBasePath}`;
  const keys = { jwksFetch: () => auth.api.getJwks(), jwksCacheKey: {} };
  return {
    /**
     * Checks the signature, issuer, audience (the resource the token must be for), expiry and the
     * `mcp` scope. It says nothing about the assistant: the caller reads that from the database.
     */
    async verifyAccessToken(token: string, audience: string): Promise<VerifiedAccessToken> {
      try {
        const payload = await verifyBearerToken(token, {
          verifyOptions: { issuer, audience },
          requiredScopes: [mcpScope],
          ...keys,
        });
        const { sub, iat, [assistantClaim]: granted } = claims.parse(payload);
        // On top of the audience: the consent behind the token was given for this assistant.
        if (granted !== externalMcpAssistantId(apiURL, audience))
          return { refused: "invalid_token" };
        return { refused: undefined, userId: sub, issuedAt: new Date(iat * 1000) };
      } catch (error) {
        return {
          refused: isInsufficientScopeError(error) ? "insufficient_scope" : "invalid_token",
        };
      }
    },
    /** Whether the provider signed this authorization request and it has not expired. */
    async verifySignedQuery(oauthQuery: string) {
      return verifyOAuthQueryParams(oauthQuery, (await auth.$context).secret);
    },
    /**
     * Accepts or denies the signed request as the signed-in user whose request `headers` carry,
     * through the provider's own consent step. Returns where the browser goes next.
     */
    async consent(input: { headers: Headers; oauthQuery: string; accept: boolean }) {
      const headers = new Headers(input.headers);
      // The provider answers a JSON caller with the redirect instead of a 302.
      headers.set("accept", "application/json");
      const result = await auth.api.oauth2Consent({
        body: { accept: input.accept, oauth_query: input.oauthQuery },
        headers,
      });
      return consentRedirect.parse(result).url;
    },
  };
}

export type ExternalOAuthGateway = ReturnType<typeof createExternalOAuthGateway>;
