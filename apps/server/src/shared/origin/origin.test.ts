import { trustedOrigin } from "./origin";
import { expect, test } from "bun:test";
import { Hono } from "hono";

test("all v1 mutations require an explicit trusted origin", async () => {
  const app = new Hono()
    .use("/api/v1/*", trustedOrigin(["https://desktop.test"]))
    .all("/api/v1/example", (c) => c.text("ok"));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    expect((await app.request("/api/v1/example", { method })).status).toBe(403);
    expect(
      (await app.request("/api/v1/example", { method, headers: { origin: "https://evil.test" } }))
        .status,
    ).toBe(403);
    expect(
      (
        await app.request("/api/v1/example", {
          method,
          headers: { origin: "https://desktop.test" },
        })
      ).status,
    ).toBe(200);
  }
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    expect((await app.request("/api/v1/example", { method })).status).toBe(200);
  }
});

test("machine origin exceptions cannot authorize cookie-based browser mutations", async () => {
  const app = new Hono()
    .use("/api/v1/*", trustedOrigin(["https://desktop.test"]))
    .post("/api/v1/*", (c) => c.text("transport admitted"));
  const bearer = `Bearer sda_${"a".repeat(43)}`;
  for (const path of [
    "/devices/local-pair",
    "/devices/device/revoke",
    "/tasks/mutations",
    "/agent-work/turns/id/stop",
  ]) {
    expect(
      (
        await app.request(`/api/v1${path}`, {
          method: "POST",
          headers: { authorization: bearer, cookie: "browser-session" },
        })
      ).status,
    ).toBe(403);
  }
  for (const path of ["/agent-work/host/reconcile", "/mcp/call", "/devices/me/capabilities"]) {
    expect(
      (
        await app.request(`/api/v1${path}`, {
          method: "POST",
          headers: { cookie: "browser-session" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await app.request(`/api/v1${path}`, { method: "POST", headers: { authorization: bearer } }))
        .status,
    ).toBe(200);
  }
  for (const path of [
    "/devices/pairings",
    "/devices/pairings/id/exchange",
    "/devices/credentials/refresh",
  ]) {
    expect((await app.request(`/api/v1${path}`, { method: "POST" })).status).toBe(200);
  }
});
