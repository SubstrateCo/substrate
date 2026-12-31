import { createManagedConnection } from "./index";
import { describe, expect, test } from "bun:test";

const connection = {
  name: "Research",
  tier: "workspace" as const,
  endpoint: "https://example.com/mcp",
  auth: "bearer" as const,
  secret: "write-only-credential",
  tools: ["search"],
};

describe("managed connection input", () => {
  test.each([
    { endpoint: "http://example.com/mcp" },
    { endpoint: "https://user:secret@example.com/mcp" },
    { endpoint: "https://example.com/mcp?api_key=secret" },
    { name: " Substrate " },
    { auth: "header", headerName: "Cookie" },
    { auth: "header", headerName: "X-Forwarded-Host" },
    { auth: "oauth" },
    { auth: "none" },
    { headerName: "x-api-key" },
    { tools: ["search", "search"] },
    {
      auth: "oauth",
      oauth: {
        clientId: "client",
        authorizationUrl: "https://custom.example/authorize",
        tokenUrl: "https://custom.example/token",
        scopes: ["read"],
      },
    },
  ])("rejects an unsafe connection profile: %j", (change) => {
    expect(createManagedConnection.safeParse(connection).success).toBe(true);
    expect(createManagedConnection.safeParse({ ...connection, ...change }).success).toBe(false);
  });
});
