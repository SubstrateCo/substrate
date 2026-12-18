import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";

import { desktopAPITransport } from "./api-transport.ts";
import { expect, test } from "bun:test";

test("main stamps background calls and blocks later work after an incompatible MCP response", async () => {
  let blocked: CompatibilityPolicy | null = null;
  let requests = 0;
  let headers = new Headers();
  const transport = desktopAPITransport({
    getCookie: () => "session=main",
    authFetch: async () => {},
    blocked: () => blocked,
    onIncompatible: (policy) => {
      blocked = policy;
    },
    fetchUpstream: async (_url, init) => {
      requests++;
      headers = new Headers(init.headers);
      return Response.json(compatibilityFailure({ supportedProtocols: [apiProtocol + 1] }), {
        status: 409,
      });
    },
  });
  const mismatch = await transport("https://api.test/api/v1/mcp/call", {
    method: "POST",
    headers: { [apiProtocolHeader]: "spoofed" },
  });
  expect(headers.get(apiProtocolHeader)).toBe(String(apiProtocol));
  expect(mismatch.status).toBe(409);
  expect(await mismatch.json()).toEqual(
    compatibilityFailure({ supportedProtocols: [apiProtocol + 1] }),
  );
  const claim = await transport("https://api.test/api/v1/agent-work/host/reconcile", {
    method: "POST",
  });
  expect(claim.status).toBe(409);
  expect(requests).toBe(1);
});

test("desktop auth requests stop when the API proxy aborts them", async () => {
  const controller = new AbortController();
  const transport = desktopAPITransport({
    getCookie: () => "",
    authFetch: async (_path, options) => {
      controller.abort(new Error("API request cancelled"));
      options.signal?.throwIfAborted();
      await options.onResponse({ response: Response.json({ session: null }) });
    },
  });
  const result = await transport("https://api.example.com/api/auth/get-session", {
    method: "GET",
    signal: controller.signal,
  }).then(
    () => "completed",
    (error: Error) => error.message,
  );
  expect(result).toBe("API request cancelled");
});

test("API requests name this installation and the renderer cannot name another", async () => {
  let sent = new Headers();
  const transport = desktopAPITransport({
    getCookie: () => "session=main-only",
    authFetch: async () => {},
    installationId: "11111111-1111-4111-8111-111111111111",
    fetchUpstream: async (_url, init) => {
      sent = new Headers(init.headers);
      return Response.json({});
    },
  });
  await transport("https://api.example.com/api/v1/agents/list", {
    method: "POST",
    headers: { "x-substrate-installation": "22222222-2222-4222-8222-222222222222" },
  });
  expect(sent.get("x-substrate-installation")).toBe("11111111-1111-4111-8111-111111111111");
});

test("desktop auth transport stores cookies through the official client and hides credentials", async () => {
  let path = "";
  const transport = desktopAPITransport({
    getCookie: () => "session=main-only",
    authFetch: async (value, options) => {
      path = value;
      const response = Response.json({
        session: { id: "session-1", token: "secret" },
        user: { id: "user-1" },
      });
      response.headers.set("set-cookie", "session=secret");
      await options.onResponse({ response });
    },
  });
  const response = await transport("https://api.example.com/api/auth/get-session", {
    method: "GET",
  });
  expect(path).toBe("/get-session");
  expect(await response.json()).toEqual({ session: { id: "session-1" }, user: { id: "user-1" } });
  expect(response.headers.has("set-cookie")).toBe(false);
});

test("authoritative session refreshes retain their query through the native auth client", async () => {
  let path = "";
  const transport = desktopAPITransport({
    getCookie: () => "session=main-only",
    authFetch: async (value, options) => {
      path = value;
      await options.onResponse({
        response: Response.json(
          { session: { token: "secret" }, user: { id: "user" } },
          { headers: { "set-cookie": "session=renewed" } },
        ),
      });
    },
    fetchUpstream: async () => {
      throw new Error("Session renewal bypassed native storage");
    },
  });
  const response = await transport(
    "https://api.example.com/api/auth/get-session?disableCookieCache=true",
    { method: "GET" },
  );
  expect(path).toBe("/get-session?disableCookieCache=true");
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(await response.json()).toEqual({ session: {}, user: { id: "user" } });
});

test("desktop application requests use main-owned credentials, never renderer credentials", async () => {
  let headers = new Headers();
  const transport = desktopAPITransport({
    getCookie: () => "session=main-only",
    authFetch: async () => {
      throw new Error("Not an auth endpoint");
    },
    fetchUpstream: async (_url, options) => {
      headers = new Headers(options.headers);
      return Response.json({ ok: true });
    },
  });
  await transport("https://api.example.com/api/v1/agents/list", {
    headers: { cookie: "forged", authorization: "Bearer forged" },
  });
  expect(headers.get("cookie")).toBe("session=main-only");
  expect(headers.has("authorization")).toBe(false);
});

test("desktop renderer cannot initiate password auth or exchange tokens through the API proxy", async () => {
  let called = false;
  const transport = desktopAPITransport({
    getCookie: () => "",
    authFetch: async () => {
      called = true;
    },
  });
  for (const path of [
    "sign-in/email",
    "sign-up/email",
    "electron/token",
    "sign-out",
    "reset-password",
    "update-user/extra",
  ]) {
    const response = await transport(`https://api.example.com/api/auth/${path}`, {
      method: "POST",
    });
    expect(response.status).toBe(403);
  }
  expect(called).toBe(false);
});

test("native profile updates use the main auth client without exposing credentials", async () => {
  let forwarded:
    | { path: string; method?: string; body?: string; headers: Record<string, string> }
    | undefined;
  const transport = desktopAPITransport({
    getCookie: () => "session=main-only",
    authFetch: async (path, options) => {
      forwarded = { path, method: options.method, body: options.body, headers: options.headers };
      const response = Response.json({
        status: true,
        user: { image: "/api/v1/files/file-1/content", token: "secret" },
      });
      response.headers.set("set-cookie", "session=secret");
      await options.onResponse({ response });
    },
  });
  const body = JSON.stringify({ image: "/api/v1/files/file-1/content" });
  const response = await transport("https://api.example.com/api/auth/update-user", {
    method: "POST",
    body,
    headers: { cookie: "renderer-secret", authorization: "Bearer renderer-secret" },
  });
  expect(response.status).toBe(200);
  expect(forwarded?.path).toBe("/update-user");
  expect(forwarded?.method).toBe("POST");
  expect(forwarded?.body).toBe(body);
  expect(new Headers(forwarded?.headers).has("cookie")).toBe(false);
  expect(new Headers(forwarded?.headers).has("authorization")).toBe(false);
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(await response.json()).toEqual({
    status: true,
    user: { image: "/api/v1/files/file-1/content" },
  });
  forwarded = undefined;
  expect(
    (await transport("https://api.example.com/api/auth/update-user", { method: "GET" })).status,
  ).toBe(403);
  expect(forwarded).toBeUndefined();
});

test("kept image previews go through the session cache with only the session token", async () => {
  const cached: { url: string; headers: Headers }[] = [];
  const node: string[] = [];
  const transport = desktopAPITransport({
    getCookie: () => "better-auth.session_token=t; better-auth.session_data=refreshed",
    authFetch: async () => {},
    fetchUpstream: async (url) => {
      node.push(new URL(url).pathname);
      return Response.json({});
    },
    previewCache: {
      fetch: async (url, init) => {
        cached.push({ url, headers: new Headers(init.headers) });
        return new Response("webp");
      },
      cookie: () => "better-auth.session_token=t",
    },
  });
  const api = "https://api.example.com/api/v1";
  const query = "?organizationId=org&recordId=r";
  await transport(`${api}/file-library/image${query}`, { method: "GET" });
  await transport(`${api}/files/attachments/messages/preview${query}`, {});
  await transport(`${api}/files/pictures/avatar/actor-1?v=rev-1`, { method: "GET" });
  await transport(`${api}/files/pictures/avatar/actor-1`, { method: "GET" });
  await transport(`${api}/files/pictures/avatar/actor-1/bytes?v=rev-1`, { method: "GET" });
  await transport(`${api}/files/attachments/messages/content${query}`, { method: "GET" });
  await transport(`${api}/file-library/record${query}`, { method: "GET" });
  await transport(`${api}/file-library/image${query}`, { method: "HEAD" });
  expect(cached.map((request) => new URL(request.url).pathname)).toEqual([
    "/api/v1/file-library/image",
    "/api/v1/files/attachments/messages/preview",
    "/api/v1/files/pictures/avatar/actor-1",
  ]);
  expect(cached.map((request) => request.headers.get("cookie"))).toEqual([
    "better-auth.session_token=t",
    "better-auth.session_token=t",
    "better-auth.session_token=t",
  ]);
  // Chromium's network stack rejects a set Origin.
  expect(cached.some((request) => request.headers.has("origin"))).toBe(false);
  expect(
    cached.every((request) => request.headers.get(apiProtocolHeader) === String(apiProtocol)),
  ).toBe(true);
  expect(node).toEqual([
    "/api/v1/files/pictures/avatar/actor-1",
    "/api/v1/files/pictures/avatar/actor-1/bytes",
    "/api/v1/files/attachments/messages/content",
    "/api/v1/file-library/record",
    "/api/v1/file-library/image",
  ]);
});

test("workspace cache runs after main credentials and cannot receive renderer cache conditions", async () => {
  let checked = false;
  const transport = desktopAPITransport({
    getCookie: () => "session=main",
    authFetch: async () => {},
    workspaceCache: {
      fetch: async (value, init, upstream) => {
        const headers = new Headers(init.headers);
        expect(headers.get("cookie")).toBe("session=main");
        expect(headers.has("x-substrate-cache")).toBe(false);
        expect(headers.has("if-none-match")).toBe(false);
        checked = true;
        return upstream(value, init);
      },
    },
    fetchUpstream: async () =>
      Response.json({ ok: true }, { headers: { "set-cookie": "session=hidden" } }),
  });
  const response = await transport(
    "https://api.test/api/v1/messaging/messages?organizationId=org",
    {
      headers: { cookie: "forged", "x-substrate-cache": "forged", "if-none-match": '"forged"' },
    },
  );
  expect(checked).toBe(true);
  expect(await response.json()).toEqual({ ok: true });
  expect(response.headers.has("set-cookie")).toBe(false);
});
