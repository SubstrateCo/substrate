import type { ArchitectureConfig } from "../../layers/config.ts";
import { at, fixtureConfig, fixtureModel, ruleTester } from "../../test-support.ts";
import { layerSyntax } from "./layer-syntax.ts";

const config: ArchitectureConfig = {
  ...fixtureConfig,
  exceptions: [{ rule: "P5", files: ["db/resources.ts"], reason: "Dedicated cleanup boundary." }],
  rules: [
    {
      id: "R3",
      tag: "validate",
      layer: "route",
      forbidCalls: ["*.req.{json,query}"],
      message: "route reads raw request input (`{match}`)",
      fix: "Validate with v(target, schema)",
    },
    {
      id: "R4",
      tag: "sanitize",
      layer: "route",
      forbidNew: ["Response"],
      forbidSyntax: ["CatchClause"],
      message: "route shapes the response itself (`{match}`)",
      fix: "Return a ServiceResult",
    },
    {
      id: "R1",
      tag: "bypass",
      layer: "route",
      forbidMembers: ["repositories.*"],
      message: "route uses persistence directly (`{match}`)",
      fix: "Move the call into a service method",
    },
    {
      id: "D1",
      tag: "validate",
      layer: "database",
      forbidCalls: ["**.safeParse", "*{Schema,Input}.parse"],
      message: "database parses input (`{match}`)",
      fix: "Accept typed values",
    },
    {
      id: "P5",
      tag: "bypass",
      layer: "database",
      forbidCalls: ["*.requireResourceManagement"],
      message: "feature uses organization cleanup (`{match}`)",
      fix: "Use content access outside resource management",
    },
  ],
};
const model = fixtureModel(config);
const route = at("src/v1/tasks/routes.ts");
const database = at("db/tasks.ts");

ruleTester.run("layer-syntax", layerSyntax(config, model), {
  valid: [
    { code: 'const body = c.req.valid("json");', filename: route },
    { code: 'const note = "c.req.json()"; // await c.req.json()', filename: route },
    { code: "const body = await c.req.json();", filename: at("src/v1/tasks/service.ts") },
    { code: "const row = taskRow.parse(value);", filename: database },
    { code: "await ctx.requireAccess(id, 'view');", filename: database },
    {
      code: "await ctx.requireResourceManagement(id, 'project');",
      filename: at("db/resources.ts"),
    },
  ],
  invalid: [
    {
      code: "await ctx.requireResourceManagement(id, 'project');",
      filename: database,
      errors: [
        {
          message:
            "[P5] feature uses organization cleanup (`ctx.requireResourceManagement`). Use content access outside resource management.",
        },
      ],
    },
    {
      code: "const body = await c.req.json();",
      filename: route,
      errors: [
        {
          message:
            "[R3] route reads raw request input (`c.req.json`). Validate with v(target, schema).",
        },
      ],
    },
    {
      code: 'const q = c.req\n  .query("a");',
      filename: route,
      errors: [
        {
          line: 1,
          message:
            "[R3] route reads raw request input (`c.req.query`). Validate with v(target, schema).",
        },
      ],
    },
    {
      code: 'try { run(); } catch { return new Response("x"); }',
      filename: route,
      errors: [
        {
          message: "[R4] route shapes the response itself (`CatchClause`). Return a ServiceResult.",
        },
        { message: "[R4] route shapes the response itself (`Response`). Return a ServiceResult." },
      ],
    },
    {
      code: "await repositories.agents.list();",
      filename: route,
      errors: [
        {
          message:
            "[R1] route uses persistence directly (`repositories.agents`). Move the call into a service method.",
        },
      ],
    },
    {
      code: "z.object({}).safeParse(input);\nTaskInput.parse(input);",
      filename: database,
      errors: [
        { message: "[D1] database parses input (`().safeParse`). Accept typed values." },
        { message: "[D1] database parses input (`TaskInput.parse`). Accept typed values." },
      ],
    },
  ],
});
