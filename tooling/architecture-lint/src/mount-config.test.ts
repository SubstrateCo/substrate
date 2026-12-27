import { scanFixture, type ScannerFixtureConfig } from "./scanner-fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const group = {
  name: "rest",
  files: ["**/*.ts"],
  route: '\\.(?<method>get)\\("(?<path>[^"]+)"',
  mount: {
    files: ["**/*.ts"],
    pattern: '\\.route\\("(?<prefix>[^"]+)", (?<factory>\\w+)',
    roots: ["routes.ts"],
  },
};

void test("mount configuration rejects malformed nested values with config locations", () => {
  const cases: [ScannerFixtureConfig, RegExp][] = [
    [{ layers: [null], entrypoints: [] }, /layers\[0\].*object/],
    [{ layers: [], entrypoints: [null] }, /entrypoints\[0\].*object/],
    [{ layers: [], entrypoints: [{ ...group, mount: null }] }, /entrypoints\[0\].mount.*object/],
    [
      { layers: [], entrypoints: [{ ...group, mount: { ...group.mount, root: ["routes.ts"] } }] },
      /mount.*unknown field "root"/,
    ],
    [
      { layers: [], entrypoints: [{ ...group, mount: { ...group.mount, roots: "routes.ts" } }] },
      /mount.roots.*array of strings/,
    ],
    [
      {
        layers: [],
        entrypoints: [{ ...group, mount: { ...group.mount, bindings: { "routes.ts": null } } }],
      },
      /mount.bindings.*object/,
    ],
    [
      {
        layers: [],
        entrypoints: [
          { ...group, mount: { ...group.mount, bindings: { "routes.ts": { router: 1 } } } },
        ],
      },
      /mount.bindings.*string/,
    ],
  ];
  for (const [config, diagnostic] of cases) {
    const result = scanFixture({ "routes.ts": "" }, config);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, diagnostic);
    assert.doesNotMatch(result.stderr, /TypeError/);
  }
});

void test("same-file non-root mount retains its prefix and route source location", () => {
  const result = scanFixture(
    {
      "routes.ts": 'const owner = new Hono().get("/status", handler);\napp.route("/owner", owner);',
    },
    {
      layers: [{ name: "route", files: ["**/*.ts"] }],
      entrypoints: [group],
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).entrypoints, [
    { group: "rest", method: "GET", path: "/owner/status", file: "routes.ts", line: 1 },
  ]);
});
