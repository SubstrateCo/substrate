import { authSnapshot, requestUrl } from "./auth.ts";
import { expect, test } from "bun:test";

test("auth display snapshots retain only account display fields", () => {
  const status = {
    state: "authenticated",
    accounts: [
      {
        label: "Claude Max",
        email: "me@example.com",
        active: true,
        token: "secret",
        _meta: { private: "secret" },
      },
      { email: "missing-label@example.com" },
    ],
    accessToken: "secret",
  };
  expect(authSnapshot(status)).toEqual({
    state: "authenticated",
    accounts: [{ label: "Claude Max", email: "me@example.com", active: true }],
  });
});

test("unknown auth states remain unknown even with an account", () => {
  expect(authSnapshot({ state: "_future", accounts: [{ label: "Account" }] })).toEqual({
    state: "unknown",
    accounts: [{ label: "Account" }],
  });
});

test("malformed optional display fields do not hide a usable account", () => {
  const result = authSnapshot({
    state: "authenticated",
    accounts: [{ label: "Account", email: "me@example.com", name: null, active: "yes" }],
  });
  expect(result.accounts?.[0]).toMatchObject({ label: "Account", email: "me@example.com" });
  expect(result.accounts?.[0]?.active).toBeUndefined();
  expect(result.accounts?.[0]?.name).toBeUndefined();
  expect(authSnapshot({ state: "unauthenticated", accounts: null })).toEqual({
    state: "unauthenticated",
  });
});

test("unknown elicitation modes cannot start a browser sign-in", () => {
  expect(
    requestUrl(
      { mode: "_future", elicitationId: "device", url: "https://example.com", message: "Sign in" },
      AbortSignal.timeout(1000),
      {
        update: () => {},
        request: async (request) => request.deny(),
        urlRequest: async () => expect.unreachable("unknown mode must not reach sign-in"),
      },
    ),
  ).toEqual({ action: "decline" });
});
