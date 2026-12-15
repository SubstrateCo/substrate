import {
  externalDeniedTools,
  externalDerivedTools,
  externalServerTools,
  mcpTools,
} from "../agent-tools/tools/registry.ts";
import type { ToolDefinition } from "../agent-tools/tools/shared.ts";
import { optionalAppIds } from "../apps/index.ts";
import {
  externalDescriptionChanges,
  externalServerTool,
  externalToolSchemas,
} from "./descriptions.ts";
import { externalToolsFor, replyDescriptionChanges, replyTopLevelChanges } from "./tools.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const tools = externalToolsFor(["setup", "replying"]);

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

test("reply takes a requestId, so a retry returns the first message", () => {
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
    subscribe: [],
    update_subscription: [],
    unsubscribe: [],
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
  const published = externalToolSchemas(mcpTools.attach_file).input;
  expect(Object.keys(published.properties ?? {}).toSorted()).toEqual(
    fields(mcpTools.attach_file.input),
  );
  expect(JSON.stringify(published)).toContain("complete_upload result");
});

test("reply can ask a question and attach a file at an explicit destination without an item", () => {
  const reply = {
    requestId: crypto.randomUUID(),
    body: "Here is the draft.",
    to: { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() },
    ask: { question: "Which version should I send?" },
    attachments: [{ type: "uploaded_file", fileId: crypto.randomUUID() }],
  };
  expect(tools.reply.input.parse(reply)).toMatchObject(reply);
});

test("tool descriptions name no optional app", () => {
  const named = Object.entries(tools).flatMap(([name, tool]) =>
    optionalAppIds
      .filter((app) => new RegExp(`\\b${app}\\b`, "i").test(tool.description))
      .map((app) => `${name}: ${app}`),
  );
  expect(named).toEqual([]);
});
