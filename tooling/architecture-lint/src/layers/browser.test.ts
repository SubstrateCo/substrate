import { layerImports } from "../rules/layers/layer-imports.ts";
import { fixtureModel, at, ruleTester } from "../test-support.ts";
import type { ArchitectureConfig } from "./config.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const config: ArchitectureConfig = JSON.parse(
  readFileSync(new URL("../../../../architecture.config.json", import.meta.url), "utf8"),
);
const model = fixtureModel(config);

void test("admin source uses the browser layers and their persistence boundary", () => {
  for (const [file, layer] of [
    ["components/organizations/list.tsx", "renderer"],
    ["api/client.ts", "renderer-api"],
    ["lib/auth.ts", "renderer-lib"],
    ["queries/organizations/options.ts", "renderer-queries"],
  ]) {
    assert.equal(model.fileLayer(at(`apps/admin/src/${file}`))?.layer, layer);
  }
});

ruleTester.run("admin browser imports", layerImports(config, model), {
  valid: [
    {
      filename: at("apps/admin/src/api/client.ts"),
      code: 'import type { AppType } from "@substrate/server";',
    },
    {
      filename: at("apps/admin/src/components/organizations/list.tsx"),
      code: 'import { organization } from "@substrate/contracts";',
    },
  ],
  invalid: [
    {
      filename: at("apps/admin/src/api/client.ts"),
      code: 'import { app } from "@substrate/server";',
      errors: [{ message: /\[W1\] renderer imports server runtime code/ }],
    },
    {
      filename: at("apps/admin/src/components/organizations/list.tsx"),
      code: 'import { db } from "@substrate/database";',
      errors: [
        { message: /\[X3\] renderer imports database/ },
        { message: /\[W2\] renderer imports database/ },
      ],
    },
  ],
});
