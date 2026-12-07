import { appEnabled, type AppId } from "../../apps/index.ts";
import { turnContextSchema } from "../turn-context.ts";
import { agentWorkTools } from "./agent-work.ts";
import { calendarTools } from "./calendar.ts";
import { companyTools } from "./companies.ts";
import { contactTools } from "./contacts.ts";
import { contextTools } from "./context.ts";
import { crmTools } from "./crm.ts";
import { fileLibraryTools } from "./file-library.ts";
import { fileTools } from "./files.ts";
import { interfaceTools } from "./interfaces.ts";
import { localTools } from "./local.ts";
import { messagingTools } from "./messaging.ts";
import { recordTools } from "./records.ts";
import type { ToolDefinition } from "./shared.ts";
import { tableTools } from "./tables.ts";
import { taskTools } from "./tasks.ts";
import { z } from "zod";

/** server: the workspace API executes the call. local: the home desktop handles it. */
type ToolScope = "server" | "local";

const serverTools = {
  ...required(crmTools, ["crm"]),
  ...contactTools,
  ...companyTools,
  ...contextTools,
  ...recordTools,
  ...required(taskTools, ["tasks"]),
  ...required(tableTools, ["tables"]),
  ...required(interfaceTools, ["interfaces"]),
  ...required(calendarTools, ["calendar"]),
  ...messagingTools,
  ...fileTools,
  ...fileLibraryTools,
  ...agentWorkTools,
} as const satisfies Record<string, ToolDefinition>;

function required<T extends Record<string, ToolDefinition>>(tools: T, apps: readonly AppId[]) {
  // SAFETY: this adds app metadata without changing any tool's schemas.
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => [name, { ...tool, requiredApps: apps }]),
  ) as { [K in keyof T]: T[K] & { requiredApps: readonly AppId[] } };
}

type Scoped<T, S extends ToolScope> = { [K in keyof T]: T[K] & { scope: S } };
function scoped<T extends Record<string, ToolDefinition>, S extends ToolScope>(
  tools: T,
  scope: S,
): Scoped<T, S> {
  // SAFETY: each entry is copied with only the scope field added, which is what Scoped<T, S> describes.
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => [name, { ...tool, scope }]),
  ) as Scoped<T, S>;
}

export const mcpTools = {
  ...scoped(serverTools, "server"),
  ...scoped(localTools satisfies Record<string, ToolDefinition>, "local"),
};

export type McpToolName = keyof typeof mcpTools;
export type ServerToolName = keyof typeof serverTools;
export type LocalToolName = keyof typeof localTools;
export type McpInput<K extends McpToolName> = z.output<(typeof mcpTools)[K]["input"]>;
export type McpOutput<K extends McpToolName> = z.output<(typeof mcpTools)[K]["output"]>;

/**
 * Server tools that an external assistant cannot call, although no flag rules them out. Most are
 * flagged too; the set keeps them out if a flag changes.
 */
const externalDeniedTools: ReadonlySet<McpToolName> = new Set<McpToolName>([
  // External assistants have their own reply, which answers inbox items.
  "reply",
  // Reads a file from the agent's local folder, and runs only in a live turn. External assistants
  // upload with their own create_upload and complete_upload.
  "upload_file",
  // The host saves the bytes into the agent's working folder; a remote assistant has none and
  // gets a short-lived download URL from its own get_file_url.
  "download_file",
  // Runs only in a live turn.
  "create_channel",
]);

/**
 * One execution policy for every transport. Interfaces and external assistants deny calls that
 * agents must propose: external assistants have no approval flow yet.
 */
export function toolCallPolicy(
  name: McpToolName,
  caller: "agent" | "interface" | "external",
): "allow" | "approval" | "deny" {
  const tool: ToolDefinition & { scope: ToolScope } = mcpTools[name];
  if (caller === "external") {
    const unavailable = tool.scope !== "server" || externalDeniedTools.has(name);
    const needsTurn = tool.agentOnly || tool.ownWork || tool.liveTurnOnly;
    if (unavailable || needsTurn) return "deny";
    // The call waits for the owner as an external request, as an agent's waits as a proposal.
    return tool.approval === "owner" ? "approval" : "allow";
  }
  if (
    caller === "interface" &&
    (tool.scope !== "server" || tool.agentOnly || tool.ownWork || tool.liveTurnOnly)
  )
    return "deny";
  if (!tool.ownWork && tool.approval === "owner") return caller === "agent" ? "approval" : "deny";
  return "allow";
}

// SAFETY: these keys come directly from the nonempty tool registries above.
const serverToolName = z.enum(Object.keys(serverTools) as [ServerToolName, ...ServerToolName[]]);
// SAFETY: these keys come directly from the nonempty local tool registry.
const localToolName = z.enum(Object.keys(localTools) as [LocalToolName, ...LocalToolName[]]);

const call = {
  input: z.record(z.string(), z.json()),
  organizationId: z.string().min(1),
  agentId: z.uuid(),
  turn: turnContextSchema,
};
/** A server tool call. The host supplies scope and turn from the live per-turn MCP lease. */
export const mcpCall = z.object({ tool: serverToolName, ...call }).strict();
/** A local tool call, routed from the harness worker to the desktop's agent-work handler. */
export const localToolCall = z
  .object({ tool: localToolName, sessionId: z.string().min(1).max(200), ...call })
  .strict();

/** Tools offered on a lease. Keeper sessions can only update memory. */
export function leaseTools(
  session: "main" | "keeper",
  enabledApps: readonly AppId[] = [],
): McpToolName[] {
  if (session === "keeper") return ["update_memory"];
  // SAFETY: Object.keys reads the statically defined registry above.
  return (Object.keys(mcpTools) as McpToolName[]).filter((name) => {
    if (!toolApps(name).every((app) => appEnabled(enabledApps, app))) return false;
    return name !== "update_memory";
  });
}

/**
 * Server tools an external assistant may call through execute, with their apps on: allowed ones,
 * and ones that wait for the owner's approval.
 */
export function externalServerTools(enabledApps: readonly AppId[]): McpToolName[] {
  // SAFETY: Object.keys reads the statically defined registry above.
  return (Object.keys(mcpTools) as McpToolName[]).filter(
    (name) =>
      toolCallPolicy(name, "external") !== "deny" &&
      toolApps(name).every((app) => appEnabled(enabledApps, app)),
  );
}

export function toolApps(name: McpToolName): readonly AppId[] {
  const definition: ToolDefinition = mcpTools[name];
  return definition.requiredApps ?? [];
}
