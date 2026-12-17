import { mcpCatalog } from "@substrate/contracts/harness-runtime";

import {
  managedCatalogEntries,
  managedCatalogPreset,
  managedProviderConnection,
} from "./managed-presets";
import { describe, expect, test } from "bun:test";

const preset = (name: string) =>
  managedCatalogPreset(managedCatalogEntries.find((entry) => entry.name === name)!);

describe("managed provider setup", () => {
  test("only advertises providers with guided managed setup", () => {
    expect(managedCatalogEntries.map((entry) => managedCatalogPreset(entry).provider)).toEqual([
      "google-workspace",
      "excel",
      "exa",
      "google-developer-knowledge",
      "github",
    ]);
    const unsupported = mcpCatalog.find((entry) => entry.name === "Notion")!;
    expect(() => managedCatalogPreset(unsupported)).toThrow("not supported");
  });

  test("Exa free access discards a previous API key", () => {
    const input = managedProviderConnection(preset("Exa"), "personal", "old-key", "none");
    expect(input.auth).toBe("none");
    expect(input.secret).toBeUndefined();
    expect(input.headerName).toBeUndefined();
  });

  test("Exa account access uses its fixed API key header", () => {
    const input = managedProviderConnection(preset("Exa"), "workspace", "exa-key", "header");
    expect(input).toMatchObject({
      endpoint: "https://mcp.exa.ai/mcp",
      auth: "header",
      headerName: "x-api-key",
      secret: "exa-key",
      tier: "workspace",
      tools: [],
    });
  });

  test("GitHub tokens cannot be sent with another authentication method", () => {
    const github = preset("GitHub");
    expect(managedProviderConnection(github, "personal", "github-token")).toMatchObject({
      endpoint: "https://api.githubcopilot.com/mcp/",
      auth: "bearer",
      secret: "github-token",
      tools: [],
    });
    expect(() => managedProviderConnection(github, "personal", "token", "header")).toThrow(
      "not supported",
    );
  });

  test("Google Developer Knowledge fixes the Google API key header", () => {
    expect(
      managedProviderConnection(preset("Google Developer Knowledge"), "personal", "google-key"),
    ).toMatchObject({
      endpoint: "https://developerknowledge.googleapis.com/mcp",
      auth: "header",
      headerName: "X-Goog-Api-Key",
      secret: "google-key",
    });
  });

  test("key-based providers reject empty credentials and line breaks", () => {
    for (const name of ["GitHub", "Google Developer Knowledge"]) {
      expect(() => managedProviderConnection(preset(name), "personal", "")).toThrow();
      expect(() => managedProviderConnection(preset(name), "personal", "key\ninjected")).toThrow();
    }
  });
});
