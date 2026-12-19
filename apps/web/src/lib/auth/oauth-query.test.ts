import { encodeSignedRequest } from "@substrate/contracts/external-assistants";

import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";

import { authSearch } from "./navigation";
import {
  connectingLine,
  connectionSignIn,
  consentPageStep,
  invalidRequestNotice,
  oauthSignInStep,
  signedRequest,
  signInWithRequest,
  type SignInFailure,
} from "./oauth-query";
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

test("the sign-in page sends a valid request, and signs in normally with a refused one", () => {
  // Valid at load: the connection line, and the request goes with the sign-in.
  expect(connectionSignIn({ request: signedQuery, status: "valid" })).toEqual({
    line: connectingLine,
    notice: undefined,
    send: signedQuery,
    checking: false,
  });
  // Invalid or expired at load: the notice, and a normal sign-in without the request.
  for (const status of ["invalid", "expired"] as const)
    expect(connectionSignIn({ request: signedQuery, status })).toEqual({
      line: undefined,
      notice: invalidRequestNotice,
      send: undefined,
      checking: false,
    });
  // While the check runs, the form waits and sends nothing unchecked.
  expect(connectionSignIn({ request: signedQuery, status: "checking" })).toMatchObject({
    send: undefined,
    checking: true,
  });
  expect(connectionSignIn(undefined)).toMatchObject({ line: undefined, notice: undefined });
});

/** A sign-in endpoint that answers each call in turn and records what it was sent. */
function signInEndpoint(...answers: { error: SignInFailure }[]) {
  const sent: (string | undefined)[] = [];
  return {
    sent,
    signIn: async (oauthQuery: string | undefined) => {
      sent.push(oauthQuery);
      return answers[sent.length - 1]!;
    },
  };
}

test("a request that expires before submit is dropped and the same credentials sign in", async () => {
  const endpoint = signInEndpoint(
    { error: { status: 400, error: "invalid_signature" } },
    { error: null },
  );
  const { result, requestRefused } = await signInWithRequest(endpoint.signIn, signedQuery);
  expect(endpoint.sent).toEqual([signedQuery, undefined]);
  expect(result.error).toBeNull();
  expect(requestRefused).toBe(true);
  // Signed in, so the page goes into the app and says to connect again.
  expect(oauthSignInStep({ verificationRequired: false, requestRefused }, signedQuery)).toEqual({
    next: "app",
    notice: "invalid",
  });
});

test("wrong credentials and an accepted request are not retried", async () => {
  const wrong = signInEndpoint({ error: { status: 401, code: "INVALID_EMAIL_OR_PASSWORD" } });
  expect((await signInWithRequest(wrong.signIn, signedQuery)).requestRefused).toBe(false);
  expect(wrong.sent).toEqual([signedQuery]);
  const ordinary = signInEndpoint({ error: { status: 400, error: "invalid_signature" } });
  // Without a request there is nothing to drop.
  expect((await signInWithRequest(ordinary.signIn, undefined)).requestRefused).toBe(false);
  expect(ordinary.sent).toEqual([undefined]);
});

test("after a sign-in with a request: consent, email verification, or the app", () => {
  const url = "https://api.example.com/oauth/consent?sig=abc";
  expect(oauthSignInStep({ verificationRequired: false, continueTo: url }, signedQuery)).toEqual({
    next: "continue",
    url,
  });
  expect(oauthSignInStep({ verificationRequired: true }, signedQuery)).toEqual({
    next: "stop",
    notice: "verify",
  });
  // Signed in but the provider did not continue: into the app with the notice, never stuck.
  expect(oauthSignInStep({ verificationRequired: false }, signedQuery)).toEqual({
    next: "app",
    notice: "invalid",
  });
  // An ordinary sign-in keeps its own path, including the verify-email page.
  expect(oauthSignInStep({ verificationRequired: true }, undefined)).toBeUndefined();
  expect(oauthSignInStep({ verificationRequired: false }, undefined)).toBeUndefined();
});

test("the consent page checks the request before the session, and asks to sign in only for a valid one", () => {
  // Dead or used links say so at once, signed in or not, without a sign-in prompt.
  for (const session of ["pending", "signed-out", "signed-in"] as const) {
    expect(consentPageStep({ status: "invalid", session })).toBe("dead");
    expect(consentPageStep({ status: "expired", session })).toBe("dead");
    expect(consentPageStep({ status: "used", session })).toBe("used");
    expect(consentPageStep({ status: "checking", session })).toBe("loading");
  }
  // A valid request: sign in when signed out, the consent context when signed in.
  expect(consentPageStep({ status: "valid", session: "signed-out" })).toBe("sign-in");
  expect(consentPageStep({ status: "valid", session: "signed-in" })).toBe("consent");
  expect(consentPageStep({ status: "valid", session: "pending" })).toBe("loading");
});

test("a used request on the sign-in page is refused like an expired one", () => {
  expect(connectionSignIn({ request: signedQuery, status: "used" })).toMatchObject({
    notice: invalidRequestNotice,
    send: undefined,
  });
});
