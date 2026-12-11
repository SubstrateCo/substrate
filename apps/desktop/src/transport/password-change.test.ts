import { desktopOrigin } from "@substrate/contracts/desktop/links";

import { desktopAPITransport } from "./api-transport.ts";
import { expect, test } from "bun:test";

test("password changes reach native auth for cookie rotation without exposing the new token", async () => {
  const forwarded: { path: string; body?: string; headers: Record<string, string> }[] = [];
  const transport = desktopAPITransport({
    getCookie: () => "session=main-only",
    authFetch: async (path, options) => {
      forwarded.push({ path, body: options.body, headers: options.headers });
      await options.onResponse({
        response: Response.json(
          { token: "rotated-session-secret", user: { id: "owner" } },
          { headers: { "set-cookie": "better-auth.session_token=rotated-session-secret" } },
        ),
      });
    },
    fetchUpstream: async () => {
      throw new Error("Password changes must not bypass native auth storage.");
    },
  });
  const body = JSON.stringify({
    currentPassword: "old-password",
    newPassword: "new-password",
    revokeOtherSessions: true,
  });
  const response = await transport("https://api.example.test/api/auth/change-password", {
    method: "POST",
    body,
    headers: { cookie: "forged", authorization: "Bearer forged" },
  });
  expect(response.status).toBe(200);
  expect(forwarded).toHaveLength(1);
  expect(forwarded[0]?.path).toBe("/change-password");
  expect(forwarded[0]?.body).toBe(body);
  const headers = new Headers(forwarded[0]?.headers);
  expect(headers.get("origin")).toBe(desktopOrigin);
  expect(headers.has("cookie")).toBe(false);
  expect(headers.has("authorization")).toBe(false);
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(await response.json()).toEqual({ user: { id: "owner" } });

  forwarded.length = 0;
  expect(
    (await transport("https://api.example.test/api/auth/change-password", { method: "GET" }))
      .status,
  ).toBe(403);
  expect(
    (await transport("https://api.example.test/api/auth/change-password/extra", { method: "POST" }))
      .status,
  ).toBe(403);
  expect(forwarded).toHaveLength(0);
});
