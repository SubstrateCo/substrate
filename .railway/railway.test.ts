import desktop from "../apps/desktop/package.json";
import railway from "./railway";
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { createRailwayContext, FUNCTION_SOURCE_MAX_BYTES, project } from "railway/iac";

test("the existing web deployment owns both frontend domains and rebuilds both SPAs", async () => {
  const definition = await railway(createRailwayContext({ environment: "production" }), project);
  const resources = definition.resources?.flat() ?? [];
  const api = resources.find((r) => r.type === "service" && r.name === "api");
  const web = resources.find((r) => r.type === "service" && r.name === "web");
  if (!api || api.type !== "service") throw new Error("Missing API service.");
  if (!web || web.type !== "service") throw new Error("Missing web service.");
  expect(api.build?.dockerfilePath).toBe("deploy/api/Dockerfile");
  expect(api.build?.watchPatterns).not.toContain("apps/admin/**");
  expect(web.build?.watchPatterns).toEqual(
    expect.arrayContaining([
      "apps/admin/**",
      "apps/web/**",
      "package.json",
      "tsconfig.json",
      "turbo.json",
    ]),
  );
  expect(Object.keys(web.networking?.customDomains ?? {})).toEqual(
    expect.arrayContaining(["app.substrateco.xyz", "admin.substrateco.xyz"]),
  );
  expect(web.variables).toMatchObject({
    ADMIN_HOST: { type: "literal", value: "admin.substrateco.xyz" },
  });
  expect(api.variables).toMatchObject({
    AI_GATEWAY_API_KEY: { type: "preserve" },
    AGENT_DECISION_MODEL: { type: "literal", value: "typesafe-ai/jev-1.14.0" },
    FRONTEND_ORIGINS: { type: "literal", value: "https://admin.substrateco.xyz" },
  });
  expect(web.variables).not.toHaveProperty("AI_GATEWAY_API_KEY");
  expect(resources.some((r) => r.type === "service" && r.name === "admin")).toBe(false);
});

test("the web image includes both frontend bundles and leaves static serving out of the API image", async () => {
  const source = await readFile(new URL("../deploy/web/Dockerfile", import.meta.url), "utf8");
  const stages = source.split(/^FROM /m).slice(1);
  expect(stages).toHaveLength(2);
  expect(stages[0]).toContain("RUN bun install --frozen-lockfile\n");
  expect(stages[0]).toContain("RUN bun run build:web");
  expect(stages[1]).toContain("COPY --from=build /app/apps/web/dist /srv/web");
  expect(stages[1]).toContain("COPY --from=build /app/apps/admin/dist /srv/admin");
  expect(source).not.toMatch(/^\s*ARG\s+/m);
  const api = await readFile(new URL("../deploy/api/Dockerfile", import.meta.url), "utf8");
  expect(api).not.toContain("build:server");
  expect(api).not.toContain("admin-build");
  expect(api).toContain('CMD ["bun", "apps/server/src/main.ts"]');
});

test("website download links match packaged filenames and Intel stays opt-in until published", async () => {
  const definition = await railway(createRailwayContext({ environment: "production" }), project);
  const api = definition.resources?.flat().find((r) => r.type === "service" && r.name === "api");
  if (!api || api.type !== "service") throw new Error("Missing API service.");
  const releases = "https://github.com/SubstrateCo/substrate/releases/latest/download/";
  const macArtifact = (arch: string) =>
    desktop.build.mac.artifactName
      .replace("${productName}", desktop.build.productName)
      .replace("${arch}", arch)
      .replace("${ext}", "dmg");
  const windowsArtifact = desktop.build.nsis.artifactName
    .replace("${productName}", desktop.build.productName)
    .replace("${ext}", "exe");
  expect(api.variables).toMatchObject({
    SUBSTRATE_WINDOWS_DOWNLOAD_URL: { type: "literal", value: releases + windowsArtifact },
    SUBSTRATE_MAC_DOWNLOAD_URL: { type: "literal", value: releases + macArtifact("arm64") },
    SUBSTRATE_MAC_X64_DOWNLOAD_URL: { type: "preserve" },
  });
  const example = await Bun.file(new URL("../.env.example", import.meta.url)).text();
  expect(example).toContain(`SUBSTRATE_MAC_X64_DOWNLOAD_URL=${releases}${macArtifact("x64")}`);
});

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
