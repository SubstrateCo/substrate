import {
  externalDeniedTools,
  externalDerivedTools,
  externalServerTools,
  mcpTools,
} from "../agent-tools/tools/registry.ts";
import type { ToolDefinition } from "../agent-tools/tools/shared.ts";
import { optionalAppIds } from "../apps/index.ts";
import { searchOperations } from "../harness-runtime/mcp/discovery.ts";
import {
  externalDescriptionChanges,
  externalServerTool,
  externalToolSchemas,
} from "./descriptions.ts";
import { externalToolsFor, replyDescriptionChanges, replyTopLevelChanges } from "./tools.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const tools = externalToolsFor(["setup", "replying"]);

test("compact external discovery keeps adapted inputs and loads paging output on request", () => {
  const tool = externalServerTool(mcpTools.search);
  const schemas = externalToolSchemas(tool);
  const operations = new Map([["search", { ...tool, output: mcpTools.search.output, schemas }]]);
  const compact = searchOperations(operations, {
    names: ["search"],
    includeOutputSchema: false,
  });
  expect(compact.tools?.map(({ name }) => name)).toEqual(["search"]);
  expect(compact.tools?.[0]?.outputSchema).toBeUndefined();
  expect(compact.tools?.[0]?.inputSchema).toMatchObject({
    properties: { query: { type: "string" } },
  });
  const full = searchOperations(operations, {
    name: "search",
    includeOutputSchema: true,
  }).tool!;
  expect(full.inputSchema).toEqual(compact.tools![0]!.inputSchema);
  expect(full.outputSchema).toMatchObject({
    properties: { nextCursor: { type: ["string", "null"] } },
  });
});

test("external discovery publishes object-root union outputs for single and batch record reads", () => {
  const schemas = externalToolSchemas(mcpTools.get_records);
  const { title, description, input } = mcpTools.get_records;
  const discovered = searchOperations(
    new Map([["get_records", { title, description, input, schemas }]]),
    { name: "get_records" },
  ).tool!;
  expect(discovered.outputSchema).toMatchObject({ type: "object", anyOf: expect.any(Array) });
  const output = JSON.stringify(discovered.outputSchema);
  expect(output).toContain('"records"');
  expect(output).toContain('"$defs"');
});

test("every tool input is one strict object with named fields", () => {
  const hidden = Object.entries(tools)
    .filter(([, tool]) => {
      const schema = z.toJSONSchema(tool.input, { io: "input" });
      return (
        schema.type !== "object" || !schema.properties || schema.additionalProperties !== false
      );
    })
    .map(([name]) => name);
  expect(hidden).toEqual([]);
});

test("reply requires a requestId in its input schema", () => {
  const fields = z.toJSONSchema(tools.reply.input, { io: "input" });
  expect(fields.required).toContain("requestId");
});

test("get_skill lists the skills it serves", () => {
  expect(tools.get_skill.description).toContain("setup, replying");
  expect(externalToolsFor([]).get_skill.description).not.toContain("Skills:");
});

const fields = (schema: z.ZodType) =>
  Object.keys(z.toJSONSchema(schema, { io: "input" }).properties ?? {}).toSorted();

test("a derived tool keeps every input field of the registry tool, and adds only item fields", () => {
  const itemFields: Record<(typeof externalDerivedTools)[number], string[]> = {
    reply: ["expectedRevision", "itemId"],
    create_subscriptions: [],
    update_subscriptions: [],
    delete_subscriptions: [],
    list_subscriptions: [],
  };
  for (const name of externalDerivedTools)
    expect(fields(tools[name].input)).toEqual(
      [...fields(mcpTools[name].input), ...itemFields[name]].toSorted(),
    );
  expect(fields(tools.reply.output)).toEqual(
    [...fields(mcpTools.reply.output), "handledItemId"].toSorted(),
  );
});

test("every description change still finds its text in the registry", () => {
  const replyTopLevel = mcpTools.reply.input.shape.topLevel.description ?? "";
  const missing = [
    ...replyDescriptionChanges.filter(([find]) => !mcpTools.reply.description.includes(find)),
    ...replyTopLevelChanges.filter(([find]) => !replyTopLevel.includes(find)),
    ...externalDescriptionChanges.filter(
      ([find]) =>
        // SAFETY: Object.values reads the statically defined registry.
        !(Object.values(mcpTools) as ToolDefinition[]).some((tool) =>
          toolText(tool).includes(find),
        ),
    ),
  ];
  expect(missing).toEqual([]);
});

/** A registry tool's description with its input and output schemas, as JSON. */
function toolText(tool: ToolDefinition) {
  const schema = (value: z.ZodType) =>
    JSON.stringify(z.toJSONSchema(value, { io: "input", unrepresentable: "any" }));
  return `${tool.description} ${schema(tool.input)} ${schema(tool.output)}`;
}

/** What an assistant reads of a tool: its description and the schemas the server publishes. */
const assistantText = (tool: ToolDefinition) =>
  `${tool.description} ${JSON.stringify(externalToolSchemas(tool))}`;

test("the tools an assistant can call speak of items, and no text or schema names a tool it cannot call", () => {
  const denied = Object.keys(externalDeniedTools);
  const callable: [string, ToolDefinition][] = [
    ...externalServerTools([...optionalAppIds]).map((name): [string, ToolDefinition] => [
      name,
      externalServerTool(mcpTools[name]),
    ]),
    ...Object.entries(tools),
  ];
  const found = callable.flatMap(([name, tool]) => {
    const text = assistantText(tool);
    return [
      ...(/\b(interactive|background|this|later) turns?\b/i.test(text) ||
      text.includes("APPROVAL_PENDING")
        ? [`${name}: turn`]
        : []),
      ...(text.includes("open inbox item from your owner") ? [`${name}: owner item`] : []),
      ...denied
        .filter((other) => new RegExp(`\\b${other}\\b`).test(text))
        .map((other) => `${name}: ${other}`),
    ];
  });
  expect(found).toEqual([]);
  // Only descriptions change: the fields stay the registry's.
  const published = externalToolSchemas(mcpTools.attach_files).input;
  expect(Object.keys(published.properties ?? {}).toSorted()).toEqual(
    fields(mcpTools.attach_files.input),
  );
  expect(JSON.stringify(published)).toContain("complete_upload result");
});

test("tool descriptions name no optional app", () => {
  const named = Object.entries(tools).flatMap(([name, tool]) =>
    optionalAppIds
      .filter((app) => new RegExp(`\\b${app}\\b`, "i").test(tool.description))
      .map((app) => `${name}: ${app}`),
  );
  expect(named).toEqual([]);
});
