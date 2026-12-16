import {
  EXCEL_GRAPH_ENDPOINT,
  EXCEL_READ_RANGE_TOOL,
  createExcelOAuthPreset,
  excelOAuthTenant,
  excelReadRangeArguments,
} from "./excel";
import { createManagedConnection } from "./index";
import { expect, test } from "bun:test";

test("Excel preset pins tenant-specific delegated Graph authorization and the read adapter", () => {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  const preset = createExcelOAuthPreset({
    tenantId,
    clientId: "22222222-2222-4222-8222-222222222222",
    name: "Finance Excel",
    tier: "workspace",
  });
  expect(preset.endpoint).toBe(EXCEL_GRAPH_ENDPOINT);
  expect(preset.auth).toBe("oauth");
  expect(preset.tools).toEqual([EXCEL_READ_RANGE_TOOL]);
  expect(preset.oauth).toEqual({
    clientId: "22222222-2222-4222-8222-222222222222",
    authorizationUrl: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    scopes: ["https://graph.microsoft.com/Files.ReadWrite", "offline_access"],
  });
  expect(preset).not.toHaveProperty("secret");
});

test("Excel preset refuses shared authorities, tenant path injection, and non-app client IDs", () => {
  const input = {
    tenantId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    name: "Excel",
    tier: "personal" as const,
  };
  for (const tenantId of [
    "common",
    "organizations",
    "consumers",
    "../common",
    "https://evil.example",
  ]) {
    expect(() => createExcelOAuthPreset({ ...input, tenantId })).toThrow();
  }
  expect(() => createExcelOAuthPreset({ ...input, clientId: "not-an-app-id" })).toThrow();
});

test("Excel range budget permits 1000 cells but denies larger, reversed, and unbounded selections", () => {
  const input = { workbookId: "01ABC!123", worksheetId: "{sheet-id}" };
  for (const address of ["A1", "A1:J100", "XFD1048576"]) {
    expect(excelReadRangeArguments.safeParse({ ...input, address }).success).toBe(true);
  }
  for (const address of [
    "A1:J101",
    "A1:A1001",
    "B2:A1",
    "A:A",
    "1:1",
    "A1,B2",
    "Sheet1!A1",
    "A0",
    "XFE1",
    "A1048577",
    "a1",
    "$A$1",
    "A1')/usedRange",
  ]) {
    expect(excelReadRangeArguments.safeParse({ ...input, address }).success).toBe(false);
  }
});

test("Excel rejects target path injection and arbitrary arguments", () => {
  const input = { workbookId: "book-id", worksheetId: "sheet-id", address: "A1" };
  for (const workbookId of ["../book", "book?x=1", "book%2Fother", "https://evil.example"]) {
    expect(excelReadRangeArguments.safeParse({ ...input, workbookId }).success).toBe(false);
  }
  expect(excelReadRangeArguments.safeParse({ ...input, worksheetId: "sheet'/range" }).success).toBe(
    false,
  );
  expect(excelReadRangeArguments.safeParse({ ...input, url: "https://evil.example" }).success).toBe(
    false,
  );
});

test("Graph registration validation rejects custom destinations, token URLs, shared tenants, and write tools", () => {
  const preset = createExcelOAuthPreset({
    tenantId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    name: "Excel",
    tier: "personal",
  });
  expect(excelOAuthTenant(preset)).toBe("11111111-1111-4111-8111-111111111111");
  expect(createManagedConnection.safeParse(preset).success).toBe(true);
  const invalid = [
    { ...preset, endpoint: "https://mcp.example.com/mcp" },
    { ...preset, endpoint: `${EXCEL_GRAPH_ENDPOINT}/$batch` },
    { ...preset, endpoint: `${EXCEL_GRAPH_ENDPOINT}/` },
    { ...preset, auth: "bearer" as const, oauth: undefined, secret: "graph-token" },
    { ...preset, tools: ["update_range"] },
    { ...preset, oauth: { ...preset.oauth!, tokenUrl: "https://attacker.example.com/token" } },
    {
      ...preset,
      oauth: {
        ...preset.oauth!,
        authorizationUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      },
    },
    { ...preset, oauth: { ...preset.oauth!, scopes: ["https://graph.microsoft.com/.default"] } },
    {
      ...preset,
      oauth: {
        ...preset.oauth!,
        tokenUrl:
          "https://login.microsoftonline.com/33333333-3333-4333-8333-333333333333/oauth2/v2.0/token",
      },
    },
  ];
  for (const input of invalid) {
    expect(() => excelOAuthTenant(input)).toThrow();
    expect(createManagedConnection.safeParse(input).success).toBe(false);
  }
});

test("ordinary non-Microsoft MCP registrations remain outside the Excel profile", () => {
  expect(
    excelOAuthTenant({
      endpoint: "https://mcp.example.com/mcp",
      auth: "oauth",
      tools: ["search"],
      oauth: {
        clientId: "client",
        authorizationUrl: "https://auth.example.com/authorize",
        tokenUrl: "https://auth.example.com/token",
        scopes: ["search"],
      },
    }),
  ).toBeUndefined();
});
