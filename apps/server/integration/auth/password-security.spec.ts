import type { TestAccount } from "../test-support/auth";
import { testClientHeaders } from "../test-support/client-ip";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { Mailpit } from "../test-support/mailpit";
import {
  expect,
  type APIRequestContext,
  type APIResponse,
  type PlaywrightWorkerArgs,
} from "@playwright/test";

const origin = appOrigin;

// These real auth endpoints allow only three requests per IP in ten seconds.
async function admitted(send: () => Promise<APIResponse>) {
  let response = await send();
  if (response.status() === 429)
    await expect
      .poll(
        async () => {
          response = await send();
          return response.status();
        },
        { timeout: 15_000, intervals: [1_000] },
      )
      .not.toBe(429);
  return response;
}

async function accountContexts(playwright: PlaywrightWorkerArgs["playwright"], baseURL: string) {
  const createContext = () =>
    playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { origin, ...testClientHeaders() },
    });
  const [primary, other, anonymous] = await Promise.all([
    createContext(),
    createContext(),
    createContext(),
  ]);
  const contexts = [primary, other, anonymous];
  const suffix = crypto.randomUUID();
  const account: TestAccount = {
    name: "Password owner",
    email: `password-${suffix}@example.test`,
    password: `Original-${suffix}!`,
  };
  const mail = new Mailpit(primary);
  const created = await admitted(() =>
    primary.post("/api/auth/sign-up/email", { data: { ...account, callbackURL: "/login" } }),
  );
  expect(created.ok()).toBe(true);
  const verification = new URL(
    await mail.link(account.email, "Verify your Substrate email", "/api/auth/verify-email"),
  );
  const verified = await primary.get(`${verification.pathname}${verification.search}`, {
    maxRedirects: 0,
  });
  expect(verified.status()).toBe(302);
  const login = (request: APIRequestContext) =>
    admitted(() =>
      request.post("/api/auth/sign-in/email", {
        data: { email: account.email, password: account.password },
      }),
    );
  expect((await login(primary)).ok()).toBe(true);
  const signedIn = await login(other);
  expect(signedIn.ok()).toBe(true);
  return {
    primary,
    other,
    anonymous,
    account,
    mail,
    dispose: () => Promise.all(contexts.map((context) => context.dispose())),
  };
}

async function session(request: APIRequestContext) {
  const response = await request.get("/api/auth/get-session", {
    params: { disableCookieCache: true },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

test("changing a password revokes other devices and emails the owner without trusting a client opt-out", async ({
  playwright,
  apiURL,
}) => {
  test.setTimeout(60_000);
  const fixture = await accountContexts(playwright, apiURL);
  const { primary, other, anonymous, account, mail } = fixture;
  const newPassword = `Changed-${crypto.randomUUID()}!`;
  try {
    const beforeMail = await mail.messageIds(account.email);
    const change = (request: APIRequestContext, currentPassword: string, password = newPassword) =>
      admitted(() =>
        request.post("/api/auth/change-password", {
          data: { currentPassword, newPassword: password, revokeOtherSessions: false },
        }),
      );
    expect((await change(anonymous, account.password)).status()).toBe(401);
    expect((await change(primary, "wrong-password")).ok()).toBe(false);
    expect((await change(primary, account.password, "short")).ok()).toBe(false);
    const untrusted = await admitted(() =>
      primary.post("/api/auth/change-password", {
        headers: { origin: "https://untrusted.example.test" },
        data: { currentPassword: account.password, newPassword },
      }),
    );
    expect(untrusted.status()).toBe(403);
    expect(await mail.messageIds(account.email)).toEqual(beforeMail);
    expect(await session(other)).not.toBeNull();

    const changed = await change(primary, account.password);
    expect(changed.ok()).toBe(true);
    expect(await session(primary)).toMatchObject({ user: { email: account.email } });
    expect(await session(other)).toBeNull();
    const notice = await mail.link(
      account.email,
      "Your Substrate password changed",
      "/forgot-password",
      beforeMail,
    );
    expect(new URL(notice).origin).toBe(origin);
    const login = (password: string) =>
      admitted(() =>
        anonymous.post("/api/auth/sign-in/email", { data: { email: account.email, password } }),
      );
    expect((await login(account.password)).ok()).toBe(false);
    expect((await login(newPassword)).ok()).toBe(true);
  } finally {
    await fixture.dispose();
  }
});

test("the reset email completes recovery, revokes every existing session and sends one change notice", async ({
  playwright,
  apiURL,
}) => {
  test.setTimeout(60_000);
  const fixture = await accountContexts(playwright, apiURL);
  const { primary, other, anonymous, account, mail } = fixture;
  const newPassword = `Recovered-${crypto.randomUUID()}!`;
  try {
    const beforeMail = await mail.messageIds(account.email);
    const requested = await anonymous.post("/api/auth/request-password-reset", {
      data: { email: account.email, redirectTo: `${origin}/reset-password` },
    });
    expect(requested.ok()).toBe(true);
    const link = new URL(
      await mail.link(
        account.email,
        "Reset your Substrate password",
        "/api/auth/reset-password/",
        beforeMail,
      ),
    );
    expect(link.origin).toBe(origin);
    const callback = await anonymous.get(`${link.pathname}${link.search}`, { maxRedirects: 0 });
    expect(callback.status()).toBe(302);
    const destination = new URL(callback.headers()["location"]!);
    expect(destination.origin).toBe(origin);
    expect(destination.pathname).toBe("/reset-password");
    const token = destination.searchParams.get("token");
    expect(token).toBeTruthy();
    const reset = () =>
      anonymous.post("/api/auth/reset-password", { data: { token, newPassword } });
    expect((await reset()).ok()).toBe(true);
    expect(await session(primary)).toBeNull();
    expect(await session(other)).toBeNull();
    await mail.link(
      account.email,
      "Your Substrate password changed",
      "/forgot-password",
      beforeMail,
    );
    expect(
      (await mail.messageIds(account.email, "Your Substrate password changed")).filter(
        (id) => !beforeMail.includes(id),
      ),
    ).toHaveLength(1);
    const afterMail = await mail.messageIds(account.email);
    expect((await reset()).ok()).toBe(false);
    expect(await mail.messageIds(account.email)).toEqual(afterMail);
    const oldLogin = await admitted(() =>
      anonymous.post("/api/auth/sign-in/email", {
        data: { email: account.email, password: account.password },
      }),
    );
    expect(oldLogin.ok()).toBe(false);
    const newLogin = await admitted(() =>
      anonymous.post("/api/auth/sign-in/email", {
        data: { email: account.email, password: newPassword },
      }),
    );
    expect(newLogin.ok()).toBe(true);
  } finally {
    await fixture.dispose();
  }
});
