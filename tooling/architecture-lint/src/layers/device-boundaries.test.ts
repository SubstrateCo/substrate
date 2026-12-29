import { layerImports } from "../rules/layers/layer-imports.ts";
import { layerSyntax } from "../rules/layers/layer-syntax.ts";
import { fixtureModel, at, ruleTester } from "../test-support.ts";
import type { ArchitectureConfig } from "./config.ts";
import { readFileSync } from "node:fs";

const config: ArchitectureConfig = JSON.parse(
  readFileSync(new URL("../../../../architecture.config.json", import.meta.url), "utf8"),
);
const model = fixtureModel(config);

ruleTester.run("portable device packages reject Electron", layerImports(config, model), {
  valid: [
    {
      filename: at("apps/agent-device/src/runtime/daemon.ts"),
      code: 'import { capture } from "@substrate/contracts/interfaces";',
    },
  ],
  invalid: [
    "apps/agent-device",
    "packages/agent-host",
    "packages/harness-runtime",
    "packages/client-storage",
  ].map((root) => ({
    filename: at(`${root}/src/example.ts`),
    code: 'import type { BrowserWindow } from "electron";',
    errors: [{ message: /\[AD1\] portable device code imports/ }],
  })),
});
ruleTester.run("desktop shell rejects execution packages", layerImports(config, model), {
  valid: [
    {
      filename: at("apps/desktop/src/main.ts"),
      code: 'import { frame } from "@substrate/contracts/interfaces";',
    },
  ],
  invalid: ["agent-host", "harness-runtime"].map((name) => ({
    filename: at("apps/desktop/src/main.ts"),
    code: `import { runtime } from "@substrate/${name}";`,
    errors: [{ message: /\[X3\]/ }, { message: /\[AD2\]/ }],
  })),
});
ruleTester.run("renderer cannot restore removed execution bridges", layerSyntax(config, model), {
  valid: [
    { filename: at("apps/web/src/api/device/runtime.ts"), code: "window.substrateLocalDevice;" },
  ],
  invalid: [
    "window.substrateAgentWork;",
    'window["substrateHarness"];',
    "const { substrateHarness } = window;",
  ].map((code) => ({
    filename: at("apps/web/src/api/device/runtime.ts"),
    code,
    errors: Array.from({ length: code.includes("const {") ? 2 : 1 }, () => ({
      message: /\[AD3\]/,
    })),
  })),
});
