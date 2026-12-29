import { scanFixture } from "./scanner-fixture.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const scanner = join(root, ".opencode/skills/codebase-architecture/scripts/scan.ts");
const config = JSON.parse(readFileSync(join(root, "architecture.config.json"), "utf8"));

void test("server config covers app handlers, conditional seed mounts and infrastructure", () => {
  const server = "apps/server/src";
  const result = scanFixture(
    {
      [`${server}/app.ts`]: `
        import { createSeed } from "./e2e/seed-routes";
        app.get("/health", handler).get("/ready", handler);
        if (e2eSeed) app.route("/api/e2e", e2eSeed);
      `,
      [`${server}/e2e/seed-routes.ts`]: `
        export function createSeed() { return app.post("/seed/actor", handler); }
      `,
      [`${server}/shared/redis-subscription.ts`]: "export function subscribe() {}",
      [`${server}/infrastructure/lifecycle.ts`]: "export function runServer() {}",
      [`${server}/infrastructure/readiness.ts`]: `
        import { sql } from "drizzle-orm";
        export function ping(db) { return db.execute(sql\`SELECT 1\`); }
      `,
      [`${server}/e2e/seed-service.ts`]: `
        import * as schema from "@substrate/database/schema";
        export function seed(db) { return db.insert(schema.user); }
      `,
    },
    config,
  );
  assert.equal(result.status, 0, result.stderr);
  const scan: {
    entrypoints: { method: string; path: string }[];
    layers: Record<string, number>;
  } = JSON.parse(result.stdout);
  assert.deepEqual(
    Object.fromEntries(
      ["composition", "adapter", "e2e-seed", "route"].map((layer) => [layer, scan.layers[layer]]),
    ),
    { composition: 2, adapter: 2, "e2e-seed": 1, route: 1 },
  );
  assert.deepEqual(scan.entrypoints.map(({ method, path }) => `${method} ${path}`).sort(), [
    "GET /health",
    "GET /ready",
    "POST /api/e2e/seed/actor",
  ]);
});

void test("scanner follows nested and variable mounts at both API prefixes", () => {
  const fixture = mkdtempSync(join(tmpdir(), "architecture-scanner-"));
  try {
    const sources = {
      "app.ts": `
        import { createProducts } from "./product-routes";
        const products = createProducts();
        app.route("/api/v1", products).route("/api/mobile", products);
        app.route("/api/v1", realtime.app).route("/api/mobile", realtime.app);
      `,
      "product-routes.ts": `
        import { createTasks as taskRoutes } from "./tasks/routes";
        import { createWork } from "./work/routes";
        app.route("/tasks", taskRoutes()).route("/work", createWork());
      `,
      "tasks/routes.ts": `
        export function createTasks() {
          return app.get("/project", handler).post("/mutations", handler);
        }
      `,
      "work/routes.ts": `
        import { createHost } from "./host-routes";
        export function createWork() {
          const owner = new Hono().get("/status", handler);
          return app.route("/owner", owner).route("/host", createHost());
        }
      `,
      "work/host-routes.ts": `
        export function createHost() { return app.post("/claim", handler); }
      `,
      "realtime/routes.ts": `
        export function createRealtime() {
          return app.get("/realtime", () => c.get("connection"));
        }
      `,
      "unused/routes.ts": `
        export function createTasks() { return app.get("/unused", handler); }
      `,
    };
    for (const [file, text] of Object.entries(sources)) {
      const path = join(fixture, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const group = config.entrypoints[0];
    const fixtureConfig = {
      root: ".",
      languages: ["typescript"],
      layers: [{ name: "route", files: ["**/*.ts"] }],
      entrypoints: [
        {
          ...group,
          files: ["**/routes.ts", "**/*-routes.ts"],
          mount: {
            ...group.mount,
            files: ["**/*.ts"],
            roots: ["app.ts"],
            bindings: { "app.ts": { "realtime.app": "realtime/routes.ts" } },
          },
        },
      ],
    };
    const configPath = join(fixture, "architecture.config.json");
    writeFileSync(configPath, JSON.stringify(fixtureConfig));
    const run = (entry?: string): { method: string; path: string }[] => {
      const result = spawnSync(
        "bun",
        [scanner, "--config", configPath, "--json", ...(entry ? ["--entry", entry] : [])],
        { encoding: "utf8" },
      );
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout).entrypoints;
    };
    const expected = ["/api/v1", "/api/mobile"].flatMap((prefix) => [
      `GET ${prefix}/tasks/project`,
      `POST ${prefix}/tasks/mutations`,
      `GET ${prefix}/work/owner/status`,
      `POST ${prefix}/work/host/claim`,
      `GET ${prefix}/realtime`,
    ]);
    assert.deepEqual(
      run()
        .map((entry) => `${entry.method} ${entry.path}`)
        .sort(),
      [...expected, "GET (unmounted) /unused"].sort(),
    );
    assert.deepEqual(
      run("/api/mobile/tasks")
        .map((entry) => `${entry.method} ${entry.path}`)
        .sort(),
      ["GET /api/mobile/tasks/project", "POST /api/mobile/tasks/mutations"],
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
