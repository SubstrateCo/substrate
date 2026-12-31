import { createManagedConnection } from "./index";
import { expect, test } from "bun:test";

const connection = {
  name: "Research",
  tier: "workspace" as const,
  endpoint: "https://example.com/mcp",
  auth: "bearer" as const,
  secret: "write-only-credential",
  tools: ["search"],
};

test("OAuth registrations cannot send credentials to an unreviewed provider", () => {
  expect(createManagedConnection.safeParse(connection).success).toBe(true);
  expect(
    createManagedConnection.safeParse({
      ...connection,
      auth: "oauth",
      oauth: {
        clientId: "client",
        authorizationUrl: "https://custom.example/authorize",
        tokenUrl: "https://custom.example/token",
        scopes: ["read"],
      },
    }).success,
  ).toBe(false);
});
