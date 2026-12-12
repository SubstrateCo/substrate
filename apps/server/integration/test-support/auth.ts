import { appOrigin } from "./environment.js";
import { Mailpit } from "./mailpit.js";
import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";

export interface TestAccount {
  name: string;
  email: string;
  password: string;
}

/** Account fixtures share the test server's local IP. Respect one auth rate-limit window. */
export async function provisionAuthRequest(send: () => Promise<APIResponse>) {
  const response = await send();
  if (response.status() !== 429) return response;
  const headers: Partial<Record<string, string>> = response.headers();
  const seconds = Number(headers["retry-after"] ?? headers["x-retry-after"] ?? 10);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 15) return response;
  await response.dispose();
  await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
  return send();
}

export async function provisionVerifiedAccount(
  page: { request: APIRequestContext },
  mailpit: Mailpit,
  account: TestAccount,
) {
  const origin = appOrigin;
  const created = await provisionAuthRequest(() =>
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
  const signedIn = await provisionAuthRequest(() =>
    page.request.post("/api/auth/sign-in/email", {
      headers: { origin },
      data: { email: account.email, password: account.password },
    }),
  );
  expect(signedIn.ok(), "The verified test account can sign in").toBe(true);
}
