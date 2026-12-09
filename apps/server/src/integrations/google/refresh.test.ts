import { googleProductScopes } from "@substrate/contracts/integrations/google";

import { calendarSocialProviders } from "../../auth/google/calendar-accounts";
import { calendarError } from "../../v1/calendar/google";
import { syncFailure } from "../../v1/calendar/sync-worker";
import { googleAccessToken } from "./credentials";
import { GoogleError, GoogleReauthRequired, GoogleUnavailable } from "./errors";
import { captureGoogleRefresh } from "./refresh";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import type { OAuth2Tokens } from "better-auth/oauth2";
import { expect, test } from "bun:test";

const scope = googleProductScopes.calendar.join(",");

async function fixture(refresh: (token: string) => Promise<OAuth2Tokens>) {
  const providers = calendarSocialProviders({
    google: { clientId: "id", clientSecret: "secret" },
    microsoft: undefined,
  });
  if (!providers.google) throw new Error("Google was not configured.");
  const auth = betterAuth({
    baseURL: "https://api.example.test",
    secret: "google-refresh-test-secret-with-32-characters",
    database: memoryAdapter({ user: [], account: [], session: [], verification: [] }),
    account: { encryptOAuthTokens: true },
    socialProviders: {
      google: { ...providers.google, refreshAccessToken: captureGoogleRefresh(refresh) },
    },
    logger: { disabled: true },
  });
  const context = await auth.$context;
  const user = await context.internalAdapter.createUser(
    { name: "Alice", email: "alice@example.test", emailVerified: true },
    { method: "email-password" },
  );
  const account = await context.internalAdapter.createAccount({
    userId: user.id,
    providerId: "google",
    accountId: "google-subject",
    accessToken: await symmetricEncrypt({ key: context.secretConfig, data: "expired-token" }),
    accessTokenExpiresAt: new Date(0),
    refreshToken: await symmetricEncrypt({ key: context.secretConfig, data: "refresh-secret" }),
    scope,
  });
  return {
    auth,
    context,
    request: { auth, userId: user.id, accountId: account.id, product: "calendar" as const },
  };
}

async function failure(call: Promise<unknown>) {
  try {
    await call;
  } catch (error) {
    if (error instanceof GoogleError) return error;
    throw error;
  }
  throw new Error("Expected a failure.");
}

test("a temporary refresh failure stays retryable and token reads recover without reconnect", async () => {
  let attempts = 0;
  const f = await fixture(async (token) => {
    expect(token).toBe("refresh-secret");
    if (++attempts === 1)
      throw { error: "temporarily_unavailable", status: 503, error_description: "secret-body" };
    return { accessToken: "fresh-token", accessTokenExpiresAt: new Date(Date.now() + 3_600_000) };
  });
  const error = await failure(googleAccessToken(f.request));
  expect(error).toBeInstanceOf(GoogleUnavailable);
  expect(syncFailure(calendarError(error))).toEqual({
    outcome: "retry",
    errorCode: "credential_http_503",
  });
  expect(`${error} ${JSON.stringify(error)} ${error.stack}`).not.toContain("secret-body");
  expect(await googleAccessToken(f.request)).toBe("fresh-token");
  const [stored] = await f.context.internalAdapter.findAccounts(f.request.userId);
  expect(stored.accessToken).not.toBe("fresh-token");
  expect(
    await symmetricDecrypt({ key: f.context.secretConfig, data: stored.accessToken ?? "" }),
  ).toBe("fresh-token");
  expect(
    await symmetricDecrypt({ key: f.context.secretConfig, data: stored.refreshToken ?? "" }),
  ).toBe("refresh-secret");
  expect(attempts).toBe(2);
});

test("only a confirmed invalid grant stops sync for reconnect", async () => {
  const f = await fixture(async () => {
    throw { error: "invalid_grant", status: 400, error_description: "secret-body" };
  });
  const error = await failure(googleAccessToken(f.request));
  expect(error).toBeInstanceOf(GoogleReauthRequired);
  expect(syncFailure(calendarError(error))).toEqual({
    outcome: "reauth_required",
    errorCode: "reauth_required",
  });
  expect(`${error} ${JSON.stringify(error)}`).not.toContain("secret-body");
});

test("a token storage failure stays retryable even after Google refreshed successfully", async () => {
  const f = await fixture(async () => ({
    accessToken: "fresh-token",
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
  }));
  const save = f.context.internalAdapter.updateAccount.bind(f.context.internalAdapter);
  f.context.internalAdapter.updateAccount = async () => {
    throw new Error("database unavailable: password=secret");
  };
  const error = await failure(googleAccessToken(f.request));
  expect(syncFailure(calendarError(error))).toEqual({
    outcome: "retry",
    errorCode: "credential_unavailable",
  });
  expect(`${error} ${JSON.stringify(error)}`).not.toContain("password");
  f.context.internalAdapter.updateAccount = save;
  expect(await googleAccessToken(f.request)).toBe("fresh-token");
});

test("network, rate-limit and client-configuration failures do not ask the owner to reconnect", async () => {
  for (const reason of [
    new Error("network failed: refresh-secret"),
    { error: "rate_limit_exceeded", status: 429 },
    { error: "invalid_client", status: 401 },
    { error: "invalid_grant", status: 503 },
  ]) {
    const f = await fixture(async () => {
      throw reason;
    });
    const error = await failure(googleAccessToken(f.request));
    expect(syncFailure(calendarError(error)).outcome).toBe("retry");
    expect(`${error} ${JSON.stringify(error)}`).not.toContain("refresh-secret");
  }
});

test("forced token recovery uses the bound account and keeps its granted scopes", async () => {
  const f = await fixture(async () => ({
    accessToken: "forced-token",
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
  }));
  await f.context.internalAdapter.updateAccount(f.request.accountId, {
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
  });
  expect(await googleAccessToken({ ...f.request, forceRefresh: true })).toBe("forced-token");
  await f.context.internalAdapter.updateAccount(f.request.accountId, { refreshToken: null });
  expect(await failure(googleAccessToken({ ...f.request, forceRefresh: true }))).toBeInstanceOf(
    GoogleReauthRequired,
  );
});

test("concurrent accounts cannot inherit another account's invalid-grant failure", async () => {
  const gate = Promise.withResolvers<void>();
  const revoked = await fixture(async () => {
    gate.resolve();
    throw { error: "invalid_grant", status: 400 };
  });
  const outage = await fixture(async () => {
    await gate.promise;
    throw new Error("temporary network failure");
  });
  const errors = await Promise.all([
    failure(googleAccessToken(revoked.request)),
    failure(googleAccessToken(outage.request)),
  ]);
  expect(errors[0]).toBeInstanceOf(GoogleReauthRequired);
  expect(errors[1]).toBeInstanceOf(GoogleUnavailable);
});
