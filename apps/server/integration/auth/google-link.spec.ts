import { googleProductScopes } from "@substrate/contracts/integrations/google";

import { concurrently, rejected, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect, type APIRequestContext } from "@playwright/test";

const origin = appOrigin;
const tickets = "/api/v1/integrations/google/link-tickets";
const start = (request: APIRequestContext, ticket: string) =>
  request.get("/api/v1/integrations/google/link/start", { params: { ticket }, maxRedirects: 0 });

test("link tickets need a verified session, a trusted origin and a known product", async ({
  actors: { owner },
  request: anonymous,
}) => {
  await concurrently(
    async () =>
      expect(
        (
          await anonymous.post(tickets, { headers: { origin }, data: { product: "calendar" } })
        ).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await owner.request.post(tickets, {
            headers: { origin: "https://untrusted.example.test" },
            data: { product: "calendar" },
          })
        ).status(),
      ).toBe(403),
    async () =>
      rejected(
        await owner.request.post(tickets, { headers: { origin }, data: { product: "mail" } }),
      ),
    async () =>
      rejected(
        await owner.request.post(tickets, {
          headers: { origin },
          data: { product: "calendar", target: "https://untrusted.example.test/" },
        }),
      ),
    async () => {
      const unknown = await start(anonymous, "A".repeat(43));
      expect(unknown.status()).toBe(400);
      expect(unknown.headers()["content-type"]).toContain("text/html");
      expect(unknown.headers()["set-cookie"]).toBeUndefined();
    },
  );
});

test("a ticket opens Google's consent screen once, in a browser without a Substrate session", async ({
  actors: { owner },
  request: anonymous,
}) => {
  const probe = await owner.request.post("/api/auth/link-social", {
    headers: { origin },
    data: { provider: "google", callbackURL: "/", disableRedirect: true },
  });
  test.skip(!probe.ok(), "The server under test has no Google client.");

  const { ticket } = await result<{ ticket: string }>(
    await owner.request.post(tickets, { headers: { origin }, data: { product: "calendar" } }),
  );
  const first = await start(anonymous, ticket);
  expect(first.status()).toBe(302);
  const consent = new URL(first.headers()["location"] ?? "");
  expect(consent.origin).toBe("https://accounts.google.com");
  expect(consent.searchParams.get("scope")?.split(" ").sort()).toEqual(
    ["openid", "email", "profile", ...googleProductScopes.calendar].sort(),
  );
  expect(consent.searchParams.get("include_granted_scopes")).not.toBe("true");
  const cookies = first
    .headersArray()
    .filter((header) => header.name.toLowerCase() === "set-cookie");
  expect(cookies.map((cookie) => cookie.value.split("=")[0])).toEqual([
    expect.stringMatching(/(^|\.)better-auth\.state$/),
  ]);
  expect(cookies.some((cookie) => cookie.value.includes("session_token"))).toBe(false);

  const replay = await start(anonymous, ticket);
  expect(replay.status()).toBe(400);
  expect(replay.headers()["location"]).toBeUndefined();
});

test("a mobile ticket opens Google's consent screen like a desktop ticket", async ({
  actors: { owner },
  request: anonymous,
}) => {
  const probe = await owner.request.post("/api/auth/link-social", {
    headers: { origin },
    data: { provider: "google", callbackURL: "/", disableRedirect: true },
  });
  test.skip(!probe.ok(), "The server under test has no Google client.");

  const { ticket } = await result<{ ticket: string }>(
    await owner.request.post(tickets, {
      headers: { origin },
      data: { product: "calendar", target: "mobile" },
    }),
  );
  const started = await start(anonymous, ticket);
  expect(started.status()).toBe(302);
  expect(new URL(started.headers()["location"] ?? "").origin).toBe("https://accounts.google.com");
});

test("the Calendar connection accepts a product, not desktop client files, Gmail permissions or imported tokens", async ({
  actors: { owner },
}) => {
  const getAccounts = async () => {
    const response = await owner.request.get("/api/auth/list-accounts");
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const before = await getAccounts();
  const installed = {
    client_id: "local-fixture.apps.googleusercontent.com",
    client_secret: "synthetic-desktop-only",
  };
  await concurrently(
    async () => {
      const invalidTicket = await owner.request.post(tickets, {
        headers: { origin },
        data: { product: "calendar", installed },
      });
      expect(invalidTicket.status()).toBe(400);
    },
    ...[
      { scopes: ["https://www.googleapis.com/auth/gmail.readonly"] },
      { idToken: { token: "synthetic-imported-id", refreshToken: "synthetic-desktop-refresh" } },
      { additionalData: { installed } },
    ].map((input) => async () => {
      const denied = await owner.request.post("/api/auth/link-social", {
        headers: { origin },
        data: { provider: "google", callbackURL: "/", disableRedirect: true, ...input },
      });
      expect(denied.status()).toBe(400);
      expect(await denied.json()).toMatchObject({
        message: "Link a Google calendar using its supported permissions.",
      });
    }),
  );
  expect(await getAccounts()).toEqual(before);
});
