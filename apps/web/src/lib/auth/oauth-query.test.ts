import { encodeSignedRequest } from "@substrate/contracts/external-assistants";

import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";

import { authSearch } from "./navigation";
import { oauthSignInStep, signedRequest } from "./oauth-query";
import { expect, test } from "bun:test";

/**
 * A query as the provider signs it (`signParams`): the authorization request, then `exp`,
 * `ba_iat`, one `ba_param` per signed name and `sig`. Its values hold what URL encoding and JSON
 * parsing change: `+` for spaces, a literal `%20`, `=`, quotes, numbers, base64 with `+/=`.
 */
const signedQuery = [
  "response_type=code",
  `client_id=${encodeURIComponent("https://chatgpt.com/.well-known/oauth-client.json")}`,
  `redirect_uri=${encodeURIComponent("https://chatgpt.com/connector/oauth/callback")}`,
  "scope=mcp+offline_access",
  `state=${encodeURIComponent('eyJhIjoiYiJ9+/x=="quoted" a%20b')}`,
  "code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  "code_challenge_method=S256",
  `resource=${encodeURIComponent("https://api.example.com/mcp/a/0195f0a4-6b8e-7c3d-9a1b-2c3d4e5f6a7b")}`,
  "exp=1765000000",
  "ba_iat=1765000000123",
  ...[
    "ba_iat",
    "ba_param",
    "client_id",
    "code_challenge",
    "code_challenge_method",
    "exp",
    "redirect_uri",
    "resource",
    "response_type",
    "scope",
    "state",
  ].map((name) => `ba_param=${name}`),
  `sig=${encodeURIComponent("q+k/9Zx2=")}`,
].join("&");

/** What the router does to a search string on load and on navigation: parse, validate, rebuild. */
function throughRouter(search: string) {
  const validated = authSearch.parse(defaultParseSearch(search));
  return { validated, rebuilt: defaultStringifySearch(validated) };
}

test("the signed request passes the router's parse, validation and rebuild byte for byte", () => {
  const search = `?oauth=${encodeSignedRequest(signedQuery)}`;
  const first = throughRouter(search);
  expect(signedRequest(first.validated.oauth)).toBe(signedQuery);
  // A second navigation, as the consent page's Sign in link makes, changes nothing either.
  const second = throughRouter(first.rebuilt);
  expect(signedRequest(second.validated.oauth)).toBe(signedQuery);
});

test("the router rewrites the signed request when it arrives as plain parameters", () => {
  // The defect this design avoids: unknown keys go, `ba_param` turns into JSON, a redirect is added.
  const { rebuilt } = throughRouter(`?${signedQuery}`);
  expect(rebuilt).not.toContain("sig=");
  expect(rebuilt).not.toContain("response_type");
  expect(rebuilt).toContain("redirect=");
});

test("only a signed request decodes; anything else is no request", () => {
  expect(signedRequest(undefined)).toBeUndefined();
  expect(signedRequest("")).toBeUndefined();
  expect(signedRequest("not base64!")).toBeUndefined();
  expect(signedRequest(encodeSignedRequest("redirect=%2Fmessages"))).toBeUndefined();
});

test("a sign-in from an assistant's app goes on to the app, or stops with what to do", () => {
  const url = "https://api.example.com/oauth/consent?sig=abc";
  expect(oauthSignInStep({ verificationRequired: false, continueTo: url }, signedQuery)).toEqual({
    next: "continue",
    url,
  });
  expect(oauthSignInStep({ verificationRequired: true }, signedQuery)).toEqual({
    next: "stop",
    notice: "verify",
  });
  // Signed in but the provider did not continue: never fall through to onboarding.
  expect(oauthSignInStep({ verificationRequired: false }, signedQuery)).toEqual({
    next: "stop",
    notice: "expired",
  });
  // An ordinary sign-in keeps its own path, including the verify-email page.
  expect(oauthSignInStep({ verificationRequired: true }, undefined)).toBeUndefined();
  expect(oauthSignInStep({ verificationRequired: false }, undefined)).toBeUndefined();
});
