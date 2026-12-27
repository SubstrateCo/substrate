import { googleProductScopes } from "@substrate/contracts/integrations/google";

import { rejection } from "../../../../../packages/database/src/testing/rejection";
import {
  calendarSocialProviders,
  checkGoogleGrantForStorage,
  isCalendarProviderSignIn,
  requestedProvider,
} from "./calendar-accounts";
import { expect, test } from "bun:test";

test("Google is offered with identity scopes, offline access, and no sign-up", () => {
  const providers = calendarSocialProviders({
    google: { clientId: "id", clientSecret: "secret" },
    microsoft: { clientId: "id", clientSecret: "secret", tenantId: "common" },
  });
  expect(providers).toEqual({
    google: {
      clientId: "id",
      clientSecret: "secret",
      disableDefaultScope: true,
      scope: ["openid", "email", "profile"],
      includeGrantedScopes: false,
      accessType: "offline",
      prompt: "consent",
      disableSignUp: true,
      disableImplicitSignUp: true,
      refreshAccessToken: expect.any(Function),
    },
  });
});

test.each([
  undefined,
  null,
  "",
  "https://www.googleapis.com/auth/gmail.readonly",
  `openid,${googleProductScopes.calendar[0]},https://www.googleapis.com/auth/gmail.modify`,
])("rejects unsupported Google grant %s before storage", async (scope) => {
  expect(
    await rejection(checkGoogleGrantForStorage({ providerId: "google", scope })),
  ).toMatchObject({
    statusCode: 403,
    body: { message: "Google returned unsupported permissions for this connection." },
  });
});

test("allows supported Google grants and leaves bound-account token updates alone", async () => {
  for (const account of [
    { providerId: "google", scope: `openid,email,profile,${googleProductScopes.calendar[0]}` },
    {
      providerId: "google",
      scope:
        "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile",
    },
    { providerId: "credential" },
    {},
  ]) {
    expect(await checkGoogleGrantForStorage(account)).toBeUndefined();
  }
});

test("calendar providers cannot start a sign-in, but can be linked", () => {
  const signIn = (path: string, body: string) =>
    isCalendarProviderSignIn(path, requestedProvider.parse(JSON.parse(body)).provider);
  expect(signIn("/sign-in/social", JSON.stringify({ provider: "google" }))).toBe(true);
  expect(signIn("/sign-in/social", JSON.stringify({ provider: "microsoft" }))).toBe(true);
  expect(
    signIn("/link-social", JSON.stringify({ provider: "google", callbackURL: "/settings" })),
  ).toBe(false);
  expect(signIn("/sign-in/email", JSON.stringify({ email: "a@example.test" }))).toBe(false);
  expect(signIn("/sign-in/social", "null")).toBe(false);
});
