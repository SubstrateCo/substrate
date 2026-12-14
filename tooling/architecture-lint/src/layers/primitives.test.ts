import { layerImports } from "../rules/layers/layer-imports.ts";
import { fixtureModel, at, ruleTester } from "../test-support.ts";
import type { ArchitectureConfig } from "./config.ts";
import { readFileSync } from "node:fs";

const config: ArchitectureConfig = JSON.parse(
  readFileSync(new URL("../../../../architecture.config.json", import.meta.url), "utf8"),
);

for (const app of ["web", "admin"]) {
  const filename = at(`apps/${app}/src/components/ui/dialog.tsx`);
  const model = fixtureModel(config, [
    `apps/${app}/src/components/pwa/phone-overlay.tsx`,
    `apps/${app}/src/components/theme/index.ts`,
    `apps/${app}/src/components/ui/button.tsx`,
    `apps/${app}/src/api/client.ts`,
  ]);
  ruleTester.run(`${app} primitive imports`, layerImports(config, model), {
    valid: [
      { filename, code: 'import { Button } from "@/components/ui/button";' },
      { filename, code: 'export { Button } from "./button";' },
      { filename, code: 'import { Dialog } from "radix-ui";' },
      {
        filename: at(`apps/${app}/src/components/pwa/phone-overlay.tsx`),
        code: 'import { Button } from "@/components/ui/button";',
      },
    ],
    invalid: [
      ...[
        'import { PhoneOverlay } from "@/components/pwa/phone-overlay";',
        'import { PhoneOverlay } from "@/components/ui/../pwa/phone-overlay";',
        'import { PhoneOverlay } from "../pwa/phone-overlay";',
        'export { PhoneOverlay } from "../pwa/phone-overlay";',
        'export * from "../theme";',
        'import type { Theme } from "@/components/theme/theme-context";',
        'const overlay = import("../pwa/phone-overlay");',
      ].map((code) => ({
        filename,
        code,
        errors: [{ message: /\[X3\] renderer-ui imports renderer / }],
      })),
      {
        filename,
        code: 'import { client } from "../../api/client";',
        errors: [{ message: /\[X3\] renderer-ui imports renderer-api / }],
      },
    ],
  });
}
