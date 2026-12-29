import { layerImports } from "../rules/layers/layer-imports.ts";
import { layerSyntax } from "../rules/layers/layer-syntax.ts";
import { at, fixtureModel, ruleTester } from "../test-support.ts";
import type { ArchitectureConfig } from "./config.ts";
import { readFileSync } from "node:fs";

const config: ArchitectureConfig = JSON.parse(
  readFileSync(new URL("../../../../architecture.config.json", import.meta.url), "utf8"),
);
const server = "apps/server/src";
const model = fixtureModel(config, [
  `${server}/environment.ts`,
  `${server}/main.ts`,
  `${server}/shared/rate-limit/identity.ts`,
  `${server}/shared/security/oauth.ts`,
  `${server}/desktop/service.ts`,
  `${server}/desktop/routes.ts`,
]);

ruleTester.run("server configuration and transport boundaries", layerImports(config, model), {
  valid: [
    {
      filename: at(`${server}/environment.ts`),
      code: 'import { ipSources } from "./shared/rate-limit/identity";',
    },
    {
      filename: at(`${server}/infrastructure/readiness.ts`),
      code: 'import { sql } from "drizzle-orm";',
    },
    {
      filename: at(`${server}/e2e/seed-service.ts`),
      code: 'import * as schema from "@substrate/database/schema";',
    },
    {
      filename: at(`${server}/shared/endpoint.ts`),
      code: 'import type { Committed } from "@substrate/database";',
    },
    {
      filename: at(`${server}/desktop/routes.ts`),
      code: 'import type { DesktopService } from "./service";',
    },
  ],
  invalid: [
    {
      filename: at(`${server}/environment.ts`),
      code: 'import { createDesktopService } from "./desktop/service";',
      errors: [{ message: /\[X3\] config imports service/ }],
    },
    {
      filename: at(`${server}/shared/security/oauth.ts`),
      code: 'import { createDesktopService } from "../../desktop/service";',
      errors: [{ message: /\[K1\]/ }],
    },
    {
      filename: at(`${server}/e2e/seed-service.ts`),
      code: 'import { Hono } from "hono";',
      errors: [{ message: /\[S1\]/ }],
    },
    {
      filename: at(`${server}/shared/http.ts`),
      code: 'import { commit } from "@substrate/database";',
      errors: [{ message: /\[H1\]/ }],
    },
    {
      filename: at(`${server}/shared/endpoint.ts`),
      code: 'import { sql } from "drizzle-orm";',
      errors: [{ message: /\[H1\]/ }],
    },
  ],
});

ruleTester.run("HTTP helpers cannot execute database queries", layerSyntax(config, model), {
  valid: [
    {
      filename: at(`${server}/shared/http.ts`),
      code: 'respond(c, result); c.header("ETag", etag);',
    },
    {
      filename: at(`${server}/infrastructure/readiness.ts`),
      code: "await db.execute(ping);",
    },
    {
      filename: at(`${server}/e2e/seed-service.ts`),
      code: "await db.transaction(seed);",
    },
    {
      filename: at(`${server}/shared/http.ts`),
      code: 'c.header("ETag", etag); c.json({ v: value }, 200); c.body(null, 304);',
    },
  ],
  invalid: [
    {
      filename: at(`${server}/shared/http.ts`),
      code: "await db.execute(query);",
      errors: [{ message: /\[H1\]/ }],
    },
    {
      filename: at(`${server}/e2e/seed-service.ts`),
      code: "return new Response(body);",
      errors: [{ message: /\[S1\]/ }],
    },
  ],
});
