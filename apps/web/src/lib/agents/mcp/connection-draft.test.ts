import { mcpOAuthCallbackPort, oauthClientSecretKey } from "@substrate/contracts/harness-runtime";

import {
  connectionFromDraft,
  draftFromConnection,
  keepsSavedClientSecret,
  newArgRow,
  newValueRow,
  secretArgumentMessage,
  secretValueMessage,
  withRowKey,
  type McpConnectionDraft,
} from "./connection-draft";
import { describe, expect, test } from "bun:test";

const stdio = (overrides: Partial<McpConnectionDraft> = {}): McpConnectionDraft => ({
  ...draftFromConnection(),
  name: "Linear",
  transport: "stdio",
  command: "npx",
  args: ["-y", "linear-mcp", ""].map((value) => newArgRow(value)),
  ...overrides,
});

const remote = (overrides: Partial<McpConnectionDraft> = {}): McpConnectionDraft => ({
  ...draftFromConnection(),
  name: "Docs",
  transport: "http",
  url: "https://mcp.example.com/mcp",
  ...overrides,
});

const saved: NonNullable<Parameters<typeof draftFromConnection>[0]> = {
  connection: {
    id: "docs",
    name: "Docs",
    transport: "http",
    url: "https://mcp.example.com/mcp",
    headers: { "X-Region": "us" },
    secretHeaders: ["Authorization"],
    auth: { type: "oauth", clientId: "client", scopes: ["read", "write"], callbackPort: 47627 },
  },
  storedSecrets: ["Authorization", oauthClientSecretKey],
};

describe("MCP connection drafts", () => {
  test("too many secret headers marks the first excess row, leaving unrelated headers alone", () => {
    const headers = [
      newValueRow("X-Region", "us"),
      ...Array.from({ length: 51 }, (_, i) => newValueRow(`X-Key-${i}`, "value", { secret: true })),
    ];
    const result = connectionFromDraft(remote({ headers }), { existingIds: [] });
    expect(result.errors?.headers).toEqual({
      51: "Use 50 secret headers or fewer.",
    });
  });

  test("a new local server takes its ID from its name and sends typed secrets once", () => {
    const result = connectionFromDraft(
      stdio({
        environment: [
          newValueRow("REGION", "us"),
          newValueRow("LINEAR_API_KEY", "lin_123", { secret: true }),
          newValueRow(),
        ],
      }),
      { existingIds: [] },
    );
    expect(result).toEqual({
      connection: {
        id: "linear",
        name: "Linear",
        transport: "stdio",
        command: "npx",
        args: ["-y", "linear-mcp"],
        environment: { REGION: "us" },
        secretEnvironment: ["LINEAR_API_KEY"],
        auth: { type: "none" },
      },
      secrets: { LINEAR_API_KEY: "lin_123" },
    });
  });

  test("a saved connection round-trips and keeps stored secrets left blank", () => {
    expect(
      connectionFromDraft(draftFromConnection(saved), { id: "docs", existingIds: ["docs"] }),
    ).toEqual({ connection: saved.connection, secrets: {} });
  });

  test("a secret needs a value unless it is the stored one", () => {
    const draft = draftFromConnection(saved);
    const renamed = draft.headers.map((row) => (row.secret ? withRowKey(row, "X-Api-Token") : row));
    const result = connectionFromDraft(
      { ...draft, headers: [...renamed, newValueRow("X-Other", "", { secret: true })] },
      { id: "docs", existingIds: [] },
    );
    expect(result.errors?.headers).toEqual({ 1: "Enter a value.", 2: "Enter a value." });
  });

  test("a stored secret must be entered again when the URL moves to another origin", () => {
    const draft = draftFromConnection(saved);
    const options = { id: "docs", existingIds: ["docs"] };
    const samePath = connectionFromDraft({ ...draft, url: "https://mcp.example.com/v2" }, options);
    expect(samePath.errors).toBeUndefined();
    const moved = { ...draft, url: "https://mcp.example.com:8443/mcp" };
    expect(connectionFromDraft(moved, options).errors?.headers).toEqual({ 1: "Enter a value." });
    expect(keepsSavedClientSecret(moved)).toBe(false);
    expect(keepsSavedClientSecret(draft)).toBe(true);
  });

  test("a name that holds a secret turns its row into a secret", () => {
    expect(withRowKey(newValueRow(), "GITHUB_TOKEN").secret).toBe(true);
    expect(withRowKey(newValueRow(), "REGION").secret).toBe(false);
  });

  test("points plain values that look like credentials to Secret", () => {
    const result = connectionFromDraft(
      stdio({
        args: [newArgRow("--token=abc")],
        environment: [newValueRow("REGION", "us"), newValueRow("OWNER", "ghp_abcdefghijkl")],
      }),
      { existingIds: [] },
    );
    expect(result.errors?.args).toEqual({ 0: secretArgumentMessage });
    expect(result.errors?.environment).toEqual({ 1: secretValueMessage });
  });

  test("header names are unique without regard to case", () => {
    const result = connectionFromDraft(
      remote({
        headers: [
          newValueRow("Authorization", "Bearer x", { secret: true }),
          newValueRow("authorization", "Bearer y", { secret: true }),
        ],
      }),
      { existingIds: [] },
    );
    expect(result.errors?.headers).toEqual({ 1: "Use each name once." });
  });

  test("OAuth sends the client secret only with a client ID and fixes its port", () => {
    const withClient = connectionFromDraft(
      remote({ auth: "oauth", clientId: " app ", clientSecret: "shh", scopes: " read  write " }),
      { existingIds: [] },
    );
    expect(withClient.connection?.transport === "http" && withClient.connection.auth).toEqual({
      type: "oauth",
      clientId: "app",
      scopes: ["read", "write"],
      callbackPort: mcpOAuthCallbackPort,
    });
    expect(withClient.secrets).toEqual({ [oauthClientSecretKey]: "shh" });
    expect(
      connectionFromDraft(remote({ auth: "oauth", clientSecret: "shh" }), { existingIds: [] })
        .secrets,
    ).toEqual({});
    expect(
      connectionFromDraft(remote({ auth: "oauth", callbackPort: "80" }), { existingIds: [] }).errors
        ?.callbackPort,
    ).toBe("Use a port from 1024 to 65535.");
  });

  test("a new connection cannot reuse another connection's name or the built-in name", () => {
    expect(connectionFromDraft(stdio(), { existingIds: ["linear"] }).errors?.name).toBe(
      "Another connection already has this name.",
    );
    expect(
      connectionFromDraft(stdio({ name: "Substrate" }), { existingIds: [] }).errors?.name,
    ).toContain("built-in server");
  });

  test("names each missing field", () => {
    const result = connectionFromDraft(
      stdio({ name: "", command: "", environment: [newValueRow("", "1")] }),
      { existingIds: [] },
    );
    expect(result.errors?.name).toBeDefined();
    expect(result.errors?.command).toBe("Enter the command that starts the server.");
    expect(result.errors?.environment).toEqual({ 0: "Enter a name." });
    expect(connectionFromDraft(remote({ url: "" }), { existingIds: [] }).errors?.url).toBe(
      "Enter the server's URL.",
    );
  });

  test("rejects text that is not a URL and URLs with credentials", () => {
    const url = (value: string) =>
      connectionFromDraft(remote({ url: value }), { existingIds: [] }).errors?.url;
    expect(url("mcp example")).toContain("Enter a complete URL");
    expect(url("https://u:p@mcp.example.com/mcp")).toContain("without a user name, password");
  });
});
