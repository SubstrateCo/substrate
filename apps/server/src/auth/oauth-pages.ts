import { encodeSignedRequest, signedRequestParam } from "@substrate/contracts/external-assistants";

import { environment } from "../environment";
import { Hono, type Context } from "hono";

/** The API paths the OAuth provider sends the browser to: `loginPage` and `consentPage`. */
export const oauthPagePaths = { signIn: "/oauth/sign-in", consent: "/oauth/consent" } as const;

/**
 * The provider appends its signed request to these pages as ordinary query parameters
 * (`${page}?${signedQuery}`). The web app's router would parse and rewrite them, so the API
 * receives the browser first and hands the raw query string to the web page as one opaque
 * parameter. Nothing is checked here: the server verifies the signature where the request is used.
 */
export function createOAuthPageRoutes(webURL = environment.webURL) {
  const forward = (page: string) => (c: Context) => {
    const url = c.req.url;
    const start = url.indexOf("?");
    // The query string exactly as the provider signed it, not a parsed and rebuilt copy.
    const signed = start === -1 ? "" : url.slice(start + 1).split("#")[0]!;
    const target = new URL(page, webURL);
    if (signed) target.searchParams.set(signedRequestParam, encodeSignedRequest(signed));
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.redirect(target.href, 302);
  };
  return new Hono().get("/sign-in", forward("/login")).get("/consent", forward("/oauth/consent"));
}
