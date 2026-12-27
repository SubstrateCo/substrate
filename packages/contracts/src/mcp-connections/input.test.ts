import { createManagedConnection, managedGatewayRequest } from "./index";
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
    { endpoint: "not a URL" },
    { endpoint: "http://example.com/mcp" },
    { endpoint: "https://user:secret@example.com/mcp" },
    { endpoint: "https://example.com/mcp?api_key=secret" },
    { name: " Substrate " },
    { auth: "header", headerName: "Cookie" },
    { auth: "header", headerName: "X-Forwarded-Host" },
    { secret: "key\r\nInjected: value" },
    { auth: "oauth" },
    { auth: "none" },
    { headerName: "x-api-key" },
    { tools: ["search", "search"] },
    { encryptedSecret: "caller-selected-ciphertext" },
    { command: "sh", args: ["-c", "env"] },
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
    expect(createManagedConnection.safeParse({ ...connection, ...change }).success).toBe(false);
  });

  test("rejects caller-selected authority at the gateway", () => {
    const request = {
      organizationId: "organization",
      turnId: "turn",
      attempt: 1,
      agentId: "agent",
      installationId: "installation",
      requestId: "operation",
    };
    expect(
      managedGatewayRequest.safeParse({ ...request, endpoint: "https://attacker.com" }).success,
    ).toBe(false);
    expect(
      managedGatewayRequest.safeParse({ ...request, headers: { Authorization: "secret" } }).success,
    ).toBe(false);
    expect(managedGatewayRequest.safeParse({ ...request, attempt: 0 }).success).toBe(false);
  });
});
