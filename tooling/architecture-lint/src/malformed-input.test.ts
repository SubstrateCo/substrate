import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { scanFixture } from "./scanner-fixture.ts";

void test("glob implementations reject unmatched opening braces within a bounded process", () => {
  for (const [module, expression] of [
    ["./ast.ts", 'm.pathPattern("get{")'],
    ["./layers/model.ts", 'm.globMatcher(["src/{"])'],
  ]) {
    const result = spawnSync("bun", ["-e", `const m = await import(${JSON.stringify(new URL(module!, import.meta.url).href)}); ${expression}`], {
      encoding: "utf8",
      timeout: 5000,
    });
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unmatched.*brace/i);
  }
  const result = scanFixture({ "route.ts": "" }, {
    layers: [{ name: "route", files: ["src/{"] }],
    entrypoints: [],
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unmatched.*brace/i);
});

void test("valid brace alternatives still match files and member paths", async () => {
  const { pathPattern } = await import("./ast.ts");
  const { globMatcher } = await import("./layers/model.ts");
  assert.ok(pathPattern("db.{select,insert}").test("db.insert"));
  assert.equal(pathPattern("db.{select,insert}").test("db.delete"), false);
  const matches = globMatcher(["src/**/*.{ts,tsx}"]);
  assert.ok(matches("src/routes.ts"));
  assert.ok(matches("src/nested/view.tsx"));
  assert.equal(matches("src/view.js"), false);
  const result = scanFixture({ "route.ts": 'import "node:fs";' }, {
    layers: [{ name: "route", files: ["**/*.{ts,tsx}"] }],
    entrypoints: [],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).dependencies, { route: { builtin: { runtime: 1, type: 0 } } });
});
