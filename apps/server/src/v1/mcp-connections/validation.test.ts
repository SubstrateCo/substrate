import type { CreateManagedConnection } from "@substrate/contracts/mcp-connections";
import { createExcelOAuthPreset } from "@substrate/contracts/mcp-connections/excel";

import { validateManagedDestination } from "./validation";
import { describe, expect, test } from "bun:test";

const connection: CreateManagedConnection = {
  name: "Research",
  tier: "personal",
  auth: "none",
  tools: [],
  endpoint: "https://example.com/mcp",
};

describe("managed destination validation", () => {
  test.each([
    "https://127.0.0.1/mcp",
    "https://10.1.2.3/mcp",
    "https://169.254.169.254/mcp",
    "https://[::1]/mcp",
    "https://[fc00::1]/mcp",
    "https://localhost/mcp",
    "https://service.internal/mcp",
    "https://example.com./mcp",
  ])("rejects non-public destinations without discovery: %s", (endpoint) => {
    expect(() => validateManagedDestination({ ...connection, endpoint })).toThrow("public HTTPS");
  });

  test("checks OAuth destinations as well as the resource", () => {
    expect(() =>
      validateManagedDestination({
        ...connection,
        auth: "oauth",
        oauth: {
          clientId: "client",
          authorizationUrl: "https://example.com/authorize",
          tokenUrl: "https://127.0.0.1/token",
          scopes: [],
        },
      }),
    ).toThrow("public HTTPS");
  });

  test("rejects credential headers the pinned transport cannot send", () => {
    expect(() =>
      validateManagedDestination({
        ...connection,
        auth: "header",
        headerName: "X-Custom",
        secret: "credential",
      }),
    ).toThrow("not supported");
  });

  test("Google sign-in cannot send a user's Workspace token to a substituted provider", () => {
    const oauth = {
      clientId: "workspace-app",
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    };
    const sheets = {
      ...connection,
      auth: "oauth" as const,
      oauth,
      endpoint: "https://sheetsmcp.googleapis.com/mcp/v1",
    };
    expect(() => validateManagedDestination(sheets)).not.toThrow();
    for (const input of [
      { ...sheets, endpoint: "https://sheetsmcp.googleapis.com.example.org/mcp/v1" },
      { ...sheets, oauth: { ...oauth, tokenUrl: "https://example.org/token" } },
      { ...sheets, oauth: { ...oauth, authorizationUrl: "https://example.org/login" } },
    ])
      expect(() => validateManagedDestination(input)).toThrow("Google");
  });

  test("accepts only the reviewed Excel Graph destination and tenant registration", () => {
    const excel = createExcelOAuthPreset({
      tenantId: "11111111-1111-4111-8111-111111111111",
      clientId: "22222222-2222-4222-8222-222222222222",
      name: "Excel",
      tier: "workspace",
    });
    expect(() => validateManagedDestination(excel)).not.toThrow();
    for (const input of [
      { ...excel, endpoint: "https://mcp.example.com/mcp" },
      { ...excel, endpoint: `${excel.endpoint}/me/drive` },
      { ...excel, tools: ["update_range"] },
      { ...excel, oauth: { ...excel.oauth!, tokenUrl: "https://attacker.example.com/token" } },
    ]) {
      expect(() => validateManagedDestination(input)).toThrow("Excel OAuth preset");
    }
  });
});
