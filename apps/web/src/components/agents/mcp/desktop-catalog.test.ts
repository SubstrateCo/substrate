import { catalogSetup, emptyCatalogSetup } from "@/lib/agents/mcp/catalog-setup";
import { desktopCatalog } from "@/lib/agents/mcp/managed-presets";
import { describe, expect, test } from "bun:test";

describe("desktop connection catalog", () => {
  test("offers only the supported first-class providers", () => {
    expect(desktopCatalog.map((entry) => entry.id).sort()).toEqual([
      "atlassian",
      "exa",
      "github",
      "linear",
      "notion",
      "parallel",
      "sentry",
      "slack",
      "stripe",
    ]);
  });

  test.each(desktopCatalog)("keeps every supported $name credential flow", (entry) => {
    entry.auth.forEach((auth, method) => {
      const result = catalogSetup(entry, {
        ...emptyCatalogSetup(),
        method,
        token: "provider-token",
        clientId: "desktop-client",
        clientSecret: "desktop-secret",
      });
      expect(result.errors).toBeUndefined();
      expect(result.connection).toMatchObject({ catalogId: entry.id, name: entry.name });
      expect(result.signIn).toBe(auth.type === "oauth" || auth.type === "oauth-client");
      if (auth.type === "token") {
        expect(result.secrets).toEqual({ [auth.header]: `${auth.prefix}provider-token` });
      }
      if (auth.type === "oauth-client") {
        expect(result.connection).toMatchObject({
          auth: { type: "oauth", clientId: "desktop-client", callbackPort: 47627 },
        });
      }
    });
  });
});
