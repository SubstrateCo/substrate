import { allowRateLimiter } from "../shared/rate-limit/test-support";
import { createExternalMcpRoutes } from "./endpoint";
import type { ExternalMcpService } from "./service";
import { expect, mock, test } from "bun:test";
import { Hono } from "hono";

const assistantId = crypto.randomUUID();
const metadata = `https://api.example.test/.well-known/oauth-protected-resource/mcp/a/${assistantId}`;

/** Only authentication runs: every request here is refused before any tool. */
const refusing = (refusal: "invalid_token" | "insufficient_scope"): ExternalMcpService => ({
  authenticate: () => Promise.resolve(null),
  authenticateToken: () => Promise.resolve({ refused: refusal }),
  resourceMetadataUrl: () => metadata,
  setup: () => Promise.reject(new Error("refused before setup")),
  execute: () => Promise.reject(new Error("refused before any tool")),
  events: undefined,
});

const call = (service: ExternalMcpService) =>
  new Hono()
    .route("/mcp", createExternalMcpRoutes(service, allowRateLimiter))
    .request(`/mcp/a/${assistantId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer header.payload.sig" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

test("a valid token without the mcp scope gets 403 and a challenge naming the scope", async () => {
  const response = await call(refusing("insufficient_scope"));
  expect(response.status).toBe(403);
  expect(response.headers.get("WWW-Authenticate")).toBe(
    `Bearer resource_metadata="${metadata}", error="insufficient_scope", scope="mcp"`,
  );
});

test("a refused token gets 401 with invalid_token and the resource metadata", async () => {
  const response = await call(refusing("invalid_token"));
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toBe(
    `Bearer resource_metadata="${metadata}", error="invalid_token"`,
  );
});

function guardedRoutes() {
  const service = refusing("invalid_token");
  const authenticate = mock(service.authenticate.bind(service));
  const authenticateToken = mock(service.authenticateToken.bind(service));
  const app = new Hono().route(
    "/mcp",
    createExternalMcpRoutes({ ...service, authenticate, authenticateToken }, allowRateLimiter),
  );
  return { app, authenticate, authenticateToken };
}

test("browser requests and unsupported methods stop before authentication", async () => {
  const { app, authenticate, authenticateToken } = guardedRoutes();
  for (const path of ["/mcp", `/mcp/a/${assistantId}`]) {
    const browser = await app.request(path, {
      method: "POST",
      headers: { Authorization: `Bearer sbx_${"A".repeat(64)}`, Origin: "https://evil.example" },
    });
    expect(browser.status).toBe(403);
    for (const method of ["GET", "DELETE"]) {
      const response = await app.request(path, {
        method,
        headers: { Authorization: "Bearer header.payload.sig" },
      });
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("POST");
    }
  }
  expect(authenticate).not.toHaveBeenCalled();
  expect(authenticateToken).not.toHaveBeenCalled();
});

test("a path that cannot name an assistant is 404 before any credential check", async () => {
  const { app, authenticate, authenticateToken } = guardedRoutes();
  for (const id of ["not-a-uuid", "123", `${crypto.randomUUID()}x`]) {
    for (const credential of [`sbx_${"A".repeat(64)}`, "header.payload.sig"]) {
      const response = await app.request(`/mcp/a/${id}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${credential}` },
      });
      expect(response.status).toBe(404);
    }
  }
  expect(authenticate).not.toHaveBeenCalled();
  expect(authenticateToken).not.toHaveBeenCalled();
});
