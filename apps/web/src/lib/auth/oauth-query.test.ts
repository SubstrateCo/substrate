import { oauthSignInStep, signedOAuthQuery } from "./oauth-query";
import { expect, test } from "bun:test";

test("keeps the signature and only the parameters it names", () => {
  const search =
    "?client_id=c&resource=https%3A%2F%2Fapi.example.com%2Fmcp%2Fa%2F1&exp=9&sig=abc&ba_param=ba_param&ba_param=client_id&ba_param=exp&ba_param=resource&redirect=%2Fmessages";
  expect(signedOAuthQuery(search)).toBe(
    "client_id=c&resource=https%3A%2F%2Fapi.example.com%2Fmcp%2Fa%2F1&exp=9&sig=abc&ba_param=ba_param&ba_param=client_id&ba_param=exp&ba_param=resource",
  );
});

test("finds nothing on a page the provider did not send the browser to", () => {
  expect(signedOAuthQuery("?redirect=%2Fmessages")).toBeUndefined();
  expect(signedOAuthQuery("?sig=abc")).toBeUndefined();
  expect(signedOAuthQuery("")).toBeUndefined();
});

test("a sign-in from an assistant's app goes on to the app, or asks to verify the email first", () => {
  const signed = "sig=abc&ba_param=client_id&client_id=c";
  const url = "https://app.example.com/oauth/consent?sig=abc";
  expect(oauthSignInStep({ verificationRequired: false, continueTo: url }, signed)).toEqual({
    continueTo: url,
  });
  expect(oauthSignInStep({ verificationRequired: true }, signed)).toBe("verify");
  // An ordinary sign-in keeps its own path, including the verify-email page.
  expect(oauthSignInStep({ verificationRequired: true }, undefined)).toBeUndefined();
  expect(oauthSignInStep({ verificationRequired: false }, undefined)).toBeUndefined();
});
