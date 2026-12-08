import type { ToolDefinition } from "../agent-tools/tools/shared.ts";
import { externalApprovalDescription } from "./requests.ts";
import { z } from "zod";

/** An exact-text change: every occurrence of find becomes replace. */
export type TextChange = readonly [find: string, replace: string];

/** The text with each change applied in order. A test checks that every find still occurs. */
export function adaptText(text: string, changes: readonly TextChange[]): string {
  return changes.reduce((adapted, [find, replace]) => adapted.split(find).join(replace), text);
}

/**
 * The item rule in words: what an interactive turn is for an agent. The server checks it
 * (requireOwnerItem).
 */
export const ownerItemRule =
  "only for your owner's own request: pass itemId, the open inbox item from your owner that asks for it, such as their mention or direct message. A subscription item does not count";

/**
 * Changes from an agent's server tool description to the assistants': inbox items for turns, and
 * the assistants' file tools for the agent's local folder.
 */
export const externalDescriptionChanges: readonly TextChange[] = [
  [" Interactive turns only.", ` It runs ${ownerItemRule}.`],
  ["your owner's request in this turn", "your owner's request in this item"],
  ["use download_file and your own tools for them", "use get_file_url for the original"],
  ["Upload first with upload_file", "Upload first with create_upload and complete_upload"],
  ["or upload_file result", "or complete_upload result"],
  [", or save it with download_file.", ", or get its original with get_file_url."],
];

/** A server tool's description as an assistant reads it in search. */
export function externalToolDescription(definition: ToolDefinition): string {
  const adapted = adaptText(definition.description, externalDescriptionChanges);
  return definition.approval === "owner" ? externalApprovalDescription(adapted) : adapted;
}

/** A server tool as an assistant finds it in search: in item terms, with its own file tools. */
export function externalServerTool(definition: ToolDefinition): ToolDefinition {
  return { ...definition, description: externalToolDescription(definition) };
}

/** A JSON Schema with the same changes in every description, also of nested fields. */
function externalJsonSchema(schema: z.core.JSONSchema.JSONSchema): z.core.JSONSchema.JSONSchema {
  // The finds and replacements hold no character that JSON escapes, so the text stays valid.
  return z
    .custom<z.core.JSONSchema.JSONSchema>()
    .parse(JSON.parse(adaptText(JSON.stringify(schema), externalDescriptionChanges)));
}

/**
 * The JSON Schemas an assistant reads for a tool: the registry's, with the same changes. The
 * fields and their checks stay the registry's. An output is published only when it is an object.
 */
export function externalToolSchemas(tool: ToolDefinition) {
  return {
    input: externalJsonSchema(z.toJSONSchema(tool.input, { io: "input" })),
    output:
      tool.output instanceof z.ZodObject
        ? externalJsonSchema(z.toJSONSchema(tool.output, { io: "output" }))
        : undefined,
  };
}
