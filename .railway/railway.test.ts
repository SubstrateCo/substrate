import railway from "./railway";
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { createRailwayContext, FUNCTION_SOURCE_MAX_BYTES, project } from "railway/iac";

test("meeting analytics is a private daily cron function with bounded retries and only its own credentials", async () => {
  const definition = await railway(createRailwayContext({ environment: "production" }), project);
  const resources = definition.resources?.flat() ?? [];
  const analytics = resources.find((r) => r.type === "service" && r.name === "meeting-analytics");
  if (!analytics || analytics.type !== "service") throw new Error("Missing analytics function.");
  expect(analytics.kind).toBe("function");
  expect(analytics.deploy).toMatchObject({
    cronSchedule: "0 2 * * *",
    restartPolicyType: "ON_FAILURE",
    restartPolicyMaxRetries: 3,
  });
  expect(analytics.variables).toMatchObject({
    DATABASE_URL: { type: "reference", resource: "database.postgres", output: "DATABASE_URL" },
    CLOUDFLARE_ANALYTICS_API_TOKEN: { type: "preserve" },
    POSTHOG_API_KEY: { type: "reference", resource: "service.api", output: "POSTHOG_API_KEY" },
    CLOUDFLARE_SFU_APP_ID: {
      type: "reference",
      resource: "service.api",
      output: "CLOUDFLARE_SFU_APP_ID",
    },
  });
  expect(analytics.variables).not.toHaveProperty("CLOUDFLARE_SFU_APP_SECRET");
  expect(analytics.variables).not.toHaveProperty("CLOUDFLARE_TURN_KEY_API_TOKEN");
  expect(analytics.networking?.customDomains ?? {}).toEqual({});
  expect(analytics.networking?.serviceDomains ?? {}).toEqual({});
});

test("the deployed function fits Railway's source limit and has no local or npm runtime imports", async () => {
  const source = await readFile(new URL("./functions/meeting-usage.ts", import.meta.url), "utf8");
  expect(Buffer.byteLength(source)).toBeLessThanOrEqual(FUNCTION_SOURCE_MAX_BYTES);
  const imports = new Bun.Transpiler({ loader: "ts" }).scanImports(source);
  expect(imports.map((entry) => entry.path)).toEqual(["bun"]);
});
