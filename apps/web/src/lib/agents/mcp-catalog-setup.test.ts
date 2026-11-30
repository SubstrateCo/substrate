import {
  mcpCatalogEntry,
  oauthClientSecretKey,
  type McpCatalogEntry,
} from "@substrate/contracts/harness-runtime";

import { catalogSetup, emptyCatalogSetup } from "./mcp-catalog-setup";
import { describe, expect, test } from "bun:test";

const entry = (id: string): McpCatalogEntry => {
  const found = mcpCatalogEntry(id);
  if (!found) throw new Error(`No catalog entry ${id}.`);
  return found;
};

describe("catalog setup", () => {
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
