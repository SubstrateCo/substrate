import { mcpTools, toolCallPolicy, type ServerToolName } from "../agent-tools/tools/registry.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

/**
 * Workspace tools an interface script may call as `substrate.<tool>(input)`. Each call runs with
 * the viewer's own access. Reads are listed separately from writes so that writes can carry a
 * tighter budget. The shared registry denies agent-only tools and tools that need approval.
 */
// SAFETY: the shared policy allows only server tools for interfaces.
export const interfaceTools = Object.entries(mcpTools)
  .filter(([name]) => toolCallPolicy(name as keyof typeof mcpTools, "interface") === "allow")
  .map(([name]) => name) as ServerToolName[];
export const interfaceReadTools = interfaceTools.filter((name) => mcpTools[name].readOnly);
export const interfaceWriteTools = interfaceTools.filter((name) => !mcpTools[name].readOnly);

export function isInterfaceTool(name: string): name is ServerToolName {
  return interfaceTools.some((tool) => tool === name);
}

export function isInterfaceWriteTool(name: ServerToolName) {
  return interfaceWriteTools.some((tool) => tool === name);
}

/** One `substrate.<tool>` call from an interface script, made by the viewer's renderer. */
export const interfaceCall = z.strictObject({
  organizationId,
  interfaceId: z.uuid(),
  version: z.number().int().positive(),
  tool: z.enum(interfaceTools),
  input: z.record(z.string(), z.json()),
});
export type InterfaceCall = z.output<typeof interfaceCall>;
