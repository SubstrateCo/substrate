import { scanFixture } from "./scanner-fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const config = {
  languages: ["typescript"],
  layers: [
    { name: "route", files: ["route.ts"] },
    { name: "service", files: ["service.ts"] },
  ],
  entrypoints: [],
};

void test("dependency counts and runtime cycles cite runtime rather than earlier type imports", () => {
  const result = scanFixture(
    {
      "route.ts": [
        'import type { Shape } from "./service";',
        'type Module = typeof import("./service");',
        'import { type Shape as Other, run } from "./service";',
        'const modulePath = "./service";',
        "const loaded = await import(modulePath);",
        'const literal = await import("./service");',
      ].join("\n"),
      "service.ts": 'import { route } from "./route";',
    },
    config,
  );
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.dependencies.route.service, { runtime: 2, type: 2 });
  assert.deepEqual(report.cycles, [
    {
      layers: ["route", "service"],
      examples: [
        { file: "route.ts", line: 3, specifier: "./service" },
        { file: "service.ts", line: 1, specifier: "./route" },
      ],
    },
  ]);
});

void test("all-type imports do not make a runtime cycle and empty imports keep their side effect", () => {
  const result = scanFixture(
    {
      "route.ts": 'import { type Shape } from "./service";',
      "service.ts": 'import {} from "./route";',
    },
    config,
  );
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.dependencies.route.service, { runtime: 0, type: 1 });
  assert.deepEqual(report.dependencies.service.route, { runtime: 1, type: 0 });
  assert.deepEqual(report.cycles, []);
});

void test("malformed internal manifests stop tracing with the manifest location", () => {
  const result = scanFixture(
    {
      "route.ts": 'import { run } from "@fixture/internal";',
      "packages/internal/package.json": "{ broken",
    },
    config,
  );
  assert.equal(result.status, 2);
  assert.match(
    result.stderr,
    /cannot read package manifest .*packages[/\\]internal[/\\]package.json/,
  );
  assert.equal(result.stdout, "");
});

void test("valid internal manifests distinguish workspace packages from third parties", () => {
  const result = scanFixture(
    {
      "route.ts": 'import "@fixture/internal";\nimport "external";',
      "packages/internal/package.json": '{"name":"@fixture/internal"}',
    },
    config,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).dependencies.route, {
    "pkg:@fixture/internal": { runtime: 1, type: 0 },
    "3p:external": { runtime: 1, type: 0 },
  });
});
