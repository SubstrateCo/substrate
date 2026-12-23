import { layerImports } from "../rules/layers/layer-imports.ts";
import { layerSyntax } from "../rules/layers/layer-syntax.ts";
import { at, fixtureModel, ruleTester } from "../test-support.ts";
import type { ArchitectureConfig } from "./config.ts";
import { readFileSync } from "node:fs";

const config: ArchitectureConfig = JSON.parse(
  readFileSync(new URL("../../../../architecture.config.json", import.meta.url), "utf8"),
);
const model = fixtureModel(config);
const feature = (path: string) => at(`packages/database/src/features/${path}.ts`);
const toolImport = 'import { mcpTools } from "@substrate/contracts/agent-tools/tools";';

ruleTester.run("access dependencies", layerImports(config, model), {
  valid: [
    { filename: feature("mcp/records/records"), code: toolImport },
    {
      filename: feature("access-requests/repository"),
      code: 'import { shareableTypes } from "@substrate/contracts/records";',
    },
  ],
  invalid: [
    {
      filename: feature("access-requests/repository"),
      code: toolImport,
      errors: [{ message: /\[P7\]/ }],
    },
  ],
});

ruleTester.run("access decisions", layerSyntax(config, model), {
  valid: [
    { filename: feature("sharing/grants"), code: "changePermission(ctx, access, input)" },
    { filename: feature("mcp/records/records"), code: "repos.permissions.grant(input)" },
  ],
  invalid: [
    {
      filename: feature("mcp/records/records"),
      code: "permissionRepository(ctx).grant(input)",
      errors: [{ message: /\[P6\]/ }],
    },
    {
      filename: feature("projects/repository"),
      code: "changePermission(ctx, access, input)",
      errors: [{ message: /\[P6\]/ }],
    },
    {
      filename: at("apps/web/src/components/tasks/projects/editor/project-discussion-agents.tsx"),
      code: 'const canAdd = atLeast(detail.level, "comment")',
      errors: [{ message: /\[P4\]/ }],
    },
  ],
});
