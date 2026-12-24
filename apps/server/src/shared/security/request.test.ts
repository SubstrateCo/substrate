import { securityEvent, setSecurityIdentity } from "./events";
import { securityRequests } from "./request";
import { expect, spyOn, test } from "bun:test";
import { Hono } from "hono";

test("requests get server IDs, exact IPs and safe route templates without secrets", async () => {
  const lines: string[] = [];
  const app = new Hono()
    .use(securityRequests("railway", (line) => lines.push(line)))
    .post("/users/:id", (c) => {
      setSecurityIdentity({ userId: "authenticated-user", organizationId: null });
      securityEvent({ event: "auth.operation", outcome: "accepted", operation: "test" });
      return c.text("ok");
    })
    .all("*", (c) => c.text("missing", 404));
  const response = await app.request("/users/path-secret?token=query-secret", {
    method: "POST",
    headers: {
      "X-Request-Id": "spoofed-id",
      "x-real-ip": "2001:db8:1234:5678::abcd",
      "x-forwarded-for": "198.51.100.1",
      authorization: "Bearer header-secret",
    },
    body: "body-secret",
  });
  const requestId = response.headers.get("X-Request-Id");
  expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  const records = lines.map((line) => JSON.parse(line));
  expect(records).toHaveLength(2);
  expect(records[1]).toMatchObject({
    event: "http.request",
    requestId,
    method: "POST",
    route: "/users/:id",
    status: 200,
    clientIp: "2001:db8:1234:5678::abcd",
    userId: "authenticated-user",
    organizationId: null,
  });
  expect(records[0].requestId).toBe(requestId);
  expect(lines.join("")).not.toMatch(
    /spoofed-id|path-secret|query-secret|header-secret|body-secret/,
  );
  await app.request("/unknown-secret?token=another-secret");
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({ route: "unmatched", status: 404 });
  expect(lines.at(-1)).not.toMatch(/unknown-secret|another-secret/);
});

test("request summaries include early denials and finalized errors exactly once", async () => {
  const lines: string[] = [];
  const app = new Hono()
    .use(securityRequests("direct", (line) => lines.push(line)))
    .use("/denied/*", async (c) => c.text("denied", 403))
    .get("/denied/:id", (c) => c.text("unreachable"))
    .get("/error", () => {
      throw new Error("error-secret");
    });
  app.onError((_error, c) => c.text("failed", 503));
  const denied = await app.request("/denied/private-id");
  const failed = await app.request("/error");
  expect(denied.status).toBe(403);
  expect(failed.status).toBe(503);
  expect(failed.headers.get("X-Request-Id")).toBeTruthy();
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    expect.objectContaining({ event: "http.request", status: 403, route: "/denied/:id" }),
    expect.objectContaining({
      event: "http.request",
      status: 503,
      route: "/error",
      outcome: "error",
    }),
  ]);
  expect(lines.join("")).not.toMatch(/private-id|error-secret/);
});

test("auth wildcards remain templates and successful health and preflight requests stay quiet", async () => {
  const lines: string[] = [];
  const app = new Hono()
    .use(securityRequests("direct", (line) => lines.push(line)))
    .get("/health", (c) => c.text("ok"))
    .get("/ready", (c) => c.text("ok"))
    .options("*", (c) => c.body(null, 204))
    .all("/api/auth/*", (c) => c.text("ok"));
  await app.request("/health");
  await app.request("/ready");
  await app.request("/private", { method: "OPTIONS" });
  expect(lines).toHaveLength(0);
  await app.request("/api/auth/private-token?secret=hidden");
  expect(JSON.parse(lines[0]!)).toMatchObject({ route: "/api/auth/*", clientIp: null });
  expect(lines[0]).not.toMatch(/private-token|hidden/);
});

test("a failed log sink does not replace a successful response", async () => {
  const fallback = spyOn(console, "error").mockImplementation(() => {});
  try {
    const app = new Hono()
      .use(
        securityRequests("direct", () => {
          throw new Error("sink-secret");
        }),
      )
      .get("/ok", (c) => c.text("ok"));
    const response = await app.request("/ok");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  } finally {
    fallback.mockRestore();
  }
});

test("denied preflight requests are not suppressed", async () => {
  const lines: string[] = [];
  const app = new Hono()
    .use(securityRequests("direct", (line) => lines.push(line)))
    .options("/private", (c) => c.text("denied", 403));
  await app.request("/private", { method: "OPTIONS" });
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    expect.objectContaining({ method: "OPTIONS", status: 403, route: "/private" }),
  ]);
});
