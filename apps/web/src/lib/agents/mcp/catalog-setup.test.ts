import {
  mcpCatalogEntry,
  oauthClientSecretKey,
  type McpCatalogAuth,
  type McpCatalogEntry,
} from "@substrate/contracts/harness-runtime";

import { catalogSetup, emptyCatalogSetup } from "./catalog-setup";
import { describe, expect, test } from "bun:test";

const entry = (id: string): McpCatalogEntry => {
  const found = mcpCatalogEntry(id);
  if (!found) throw new Error(`No catalog entry ${id}.`);
  return found;
};

const method = (found: McpCatalogEntry, type: McpCatalogAuth["type"]) =>
  found.auth.findIndex((auth) => auth.type === type);

describe("catalog setup", () => {
  test.each([
    ["exa", "https://mcp.exa.ai/mcp", { "x-api-key": "search-key" }],
    ["parallel", "https://mcp.parallel.ai/mcp", { Authorization: "Bearer search-key" }],
  ])("sets up %s search with its API key header", (id, url, secrets) => {
    const result = catalogSetup(entry(id), {
      ...emptyCatalogSetup(),
      method: method(entry(id), "token"),
      token: " search-key ",
    });
    expect(result.errors).toBeUndefined();
    expect(result.secrets).toEqual(secrets);
    expect(result.connection).toMatchObject({ catalogId: id, transport: "http", url });
    expect(result.signIn).toBe(false);
  });

  test.each([
    ["exa", "https://mcp.exa.ai/mcp"],
    ["parallel", "https://mcp.parallel.ai/mcp"],
  ])("%s connects for free by default, with no key and no sign-in", (id, url) => {
    const result = catalogSetup(entry(id), emptyCatalogSetup());
    expect(result.errors).toBeUndefined();
    expect(result.secrets).toEqual({});
    expect(result.connection).toMatchObject({ url, auth: { type: "none" } });
    expect(
      result.connection?.transport !== "stdio" && result.connection?.secretHeaders,
    ).toBeFalsy();
    expect(result.signIn).toBe(false);
  });

  test.each([
    ["exa", "https://mcp.exa.ai/mcp?login"],
    ["parallel", "https://mcp.parallel.ai/mcp?login"],
  ])("%s browser sign-in connects to the URL that asks for a sign-in", (id, url) => {
    const result = catalogSetup(entry(id), {
      ...emptyCatalogSetup(),
      method: method(entry(id), "oauth"),
    });
    expect(result.connection).toMatchObject({ url, auth: { type: "oauth" } });
    expect(result.signIn).toBe(true);
  });

  test("an API key becomes the entry's secret header with its prefix", () => {
    const linear = entry("linear");
    const tokenMethod = linear.auth.findIndex((auth) => auth.type === "token");
    const result = catalogSetup(linear, {
      ...emptyCatalogSetup(),
      method: tokenMethod,
      token: " lin_api_1 ",
    });
    expect(result.secrets).toEqual({ Authorization: "Bearer lin_api_1" });
    expect(result.signIn).toBe(false);
    expect(result.connection?.id).toBeUndefined();
  });

  test("an OAuth app needs a client ID, and a secret when the provider requires one", () => {
    const slack = entry("slack");
    expect(catalogSetup(slack, emptyCatalogSetup()).errors).toEqual({
      clientId: "Enter the client ID.",
      clientSecret: "Enter the client secret.",
    });
    const result = catalogSetup(slack, {
      ...emptyCatalogSetup(),
      clientId: "123.456",
      clientSecret: "shh",
    });
    expect(result.connection?.transport !== "stdio" && result.connection?.auth).toMatchObject({
      type: "oauth",
      clientId: "123.456",
    });
    expect(result.secrets).toEqual({ [oauthClientSecretKey]: "shh" });
    expect(result.signIn).toBe(true);
  });

  test("an optional client secret may stay blank", () => {
    expect(
      catalogSetup(entry("dropbox"), { ...emptyCatalogSetup(), clientId: "app" }).secrets,
    ).toEqual({});
  });
});
