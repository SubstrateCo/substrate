import { appOrigin } from "./environment.js";
import { Mailpit } from "./mailpit.js";
import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import { setTimeout } from "node:timers/promises";

export interface TestAccount {
  name: string;
  email: string;
  password: string;
}

// Each worker provisions four accounts from one address. Respect the auth
// server's retry window during setup without retrying requests under test.
async function provision(send: () => Promise<APIResponse>) {
  let response = await send();
  for (let retry = 0; response.status() === 429 && retry < 4; retry++) {
    const seconds = Number(response.headers()["x-retry-after"]);
    if (!(seconds > 0 && seconds <= 10)) break;
    await response.dispose();
    await setTimeout(seconds * 1000);
    response = await send();
  }
  return response;
}

export async function provisionVerifiedAccount(
  page: { request: APIRequestContext },
  mailpit: Mailpit,
  account: TestAccount,
) {
  const origin = appOrigin;
  const created = await provision(() =>
    page.request.post("/api/auth/sign-up/email", {
      headers: { origin },
      data: { ...account, callbackURL: "/login" },
    }),
  );
  expect(created.ok(), "The test account can sign up").toBe(true);
  const link = await mailpit.link(
    account.email,
    "Verify your Substrate email",
    "/api/auth/verify-email",
  );
  const verifyURL = new URL(link);
  const verified = await page.request.get(`${verifyURL.pathname}${verifyURL.search}`, {
    maxRedirects: 0,
  });
  expect(verified.status(), "The test account verifies its email").toBeGreaterThanOrEqual(200);
  expect(verified.status(), "The test account verifies its email").toBeLessThan(400);
  const signedIn = await provision(() =>
    page.request.post("/api/auth/sign-in/email", {
      headers: { origin },
      data: { email: account.email, password: account.password },
    }),
  );
  expect(signedIn.ok(), "The verified test account can sign in").toBe(true);
}
