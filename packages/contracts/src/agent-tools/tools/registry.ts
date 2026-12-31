import { appEnabled, type AppId } from "../../apps/index.ts";
import { MAX_AGENT_UPLOAD_FILES } from "../../files/input.ts";
import { recordTypes, variantObjectKeys } from "../../records/registry.ts";
import { turnContextSchema } from "../turn-context.ts";
import { agentWorkTools } from "./agent-work.ts";
import { agentTools } from "./agents.ts";
import { calendarTools } from "./calendar.ts";
import { companyTools } from "./companies.ts";
import { contactTools } from "./contacts.ts";
import { contextTools } from "./context.ts";
import { fileLibraryTools } from "./file-library.ts";
import { fileTools } from "./files.ts";
import { inboxZeroTools } from "./inbox-zero.ts";
import { interfaceTools } from "./interfaces.ts";
import { labelTools } from "./labels.ts";
import { localTools } from "./local.ts";
import { messagingTools } from "./messaging.ts";
import { objectConfigurationTools } from "./object-configuration.ts";
import { objectTools } from "./objects.ts";
import { maxRecordBatch } from "./record-batch.ts";
import { recordTools } from "./records.ts";
import type { ToolDefinition } from "./shared.ts";
import { sidebarTools } from "./sidebar.ts";
import { tableTools } from "./tables.ts";
import { taskTools } from "./tasks.ts";
import { z } from "zod";

/** server: the workspace API executes the call. local: the home desktop handles it. */
type ToolScope = "server" | "local";

const serverTools = {
  ...contactTools,
  ...companyTools,
  ...contextTools,
  ...inboxZeroTools,
  ...recordTools,
  ...sidebarTools,
  ...labelTools,
  ...objectConfigurationTools,
  ...objectTools,
  ...required(taskTools, ["tasks"]),
  ...required(tableTools, ["tables"]),
  ...required(calendarTools, ["calendar"]),
  ...messagingTools,
  ...fileTools,
  ...fileLibraryTools,
  ...interfaceTools,
  ...agentWorkTools,
  ...agentTools,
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

/** The target collection of a call. Lists of fields, members or filters are not batches. */
type BatchCapabilities = {
  [K in McpToolName]?: {
    field: keyof z.input<(typeof mcpTools)[K]["input"]> & string;
    limit: number;
  };
};
const creates = { field: "records", limit: maxRecordBatch } as const;
const updates = { field: "updates", limit: maxRecordBatch } as const;
const byId = { field: "recordIds", limit: maxRecordBatch } as const;
const smallCreates = { field: "records", limit: 20 } as const;
const smallUpdates = { field: "updates", limit: 50 } as const;
export const toolBatches: BatchCapabilities = {
  upload_file: { field: "files", limit: MAX_AGENT_UPLOAD_FILES },
  create_labels: creates,
  update_labels: updates,
  update_record_labels: updates,
  create_tasks: creates,
  update_tasks: updates,
  create_projects: creates,
  update_projects: updates,
  create_contacts: creates,
  update_contacts: updates,
  create_companies: creates,
  update_companies: updates,
  get_records: byId,
  update_record_links: updates,
  share_records: updates,
  attach_files: creates,
  create_folders: creates,
  create_files: creates,
  update_file_records: updates,
  create_interfaces: smallCreates,
  update_interfaces: { field: "updates", limit: 20 },
  create_custom_tables: smallCreates,
  update_custom_tables: { field: "updates", limit: 20 },
  create_channels: smallCreates,
  update_channels: smallUpdates,
  update_messages: smallUpdates,
  update_threads: smallUpdates,
  update_sidebar_sections: smallUpdates,
  create_subscriptions: { field: "records", limit: 50 },
  update_subscriptions: smallUpdates,
  delete_subscriptions: { field: "recordIds", limit: 50 },
  archive_records: byId,
  delete_records: byId,
  update_custom_rows: updates,
  delete_custom_rows: updates,
  move_messages: { field: "messageIds", limit: 100 },
  remove_message_attachments: { field: "attachments", limit: 100 },
};

/**
 * Server tools that an external assistant calls as a direct tool of the same name, whose definition
 * derives from this registry's (external-assistants/tools.ts) with inbox items in place of turns.
 * Through execute they are denied, so that each has one entry point.
 */
export const externalDerivedTools = [
  "reply",
  "create_subscriptions",
  "update_subscriptions",
  "delete_subscriptions",
  "list_subscriptions",
] as const satisfies readonly ServerToolName[];

const platformSchedules =
  "The assistant's own platform schedules its work: Substrate keeps no routines or wakes for it.";

/**
 * Server tools that an external assistant cannot call, with the reason. An assistant has an
 * agent's access, so each reason is a control or a place the assistant lacks, or a tool it has
 * instead. Local tools need the home device and are denied by their scope.
 */
export const externalDeniedTools = {
  configure_inbox_zero:
    "Personal queue settings need a current verified owner request in a desktop agent turn.",
  preview_interface: "Preview rendering requires a home desktop.",
  create_agent: "Agent creation inherits a home desktop and runtime. An assistant has neither.",
  upload_file:
    "Reads a file from the agent's local folder. An assistant has no folder: it uploads with create_upload and complete_upload.",
  download_file:
    "Saves a file into the agent's local folder. An assistant has no folder: get_file_url gives it a short-lived download URL.",
  get_me: "get_overview returns the same identity, with the apps, guidance and receiving.",
  list_my_work:
    "Lists the agent's turns. An assistant has no turns: get_inbox with state all lists its handled items.",
  list_scheduled_work: platformSchedules,
  create_routine: platformSchedules,
  update_routine: platformSchedules,
  delete_routine: platformSchedules,
  wake_me: platformSchedules,
  cancel_wake: platformSchedules,
} as const satisfies Partial<Record<ServerToolName, string>>;

const externalUnavailable: ReadonlySet<string> = new Set([
  ...externalDerivedTools,
  ...Object.keys(externalDeniedTools),
]);

/**
 * One execution policy for every transport.
 * External assistants have an agent's access: a call that needs approval waits for the owner as an
 * external request. An inbox item identifies the work, not the assistant's permissions.
 */
export function toolCallPolicy(
  name: McpToolName,
  caller: "agent" | "external",
): "allow" | "approval" | "deny" {
  const tool: ToolDefinition & { scope: ToolScope } = mcpTools[name];
  if (caller === "external" && (tool.scope !== "server" || externalUnavailable.has(name)))
    return "deny";
  if (!tool.ownWork && tool.approval === "owner") return "approval";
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
  return (Object.keys(mcpTools) as McpToolName[]).filter(
    (name) => name !== "update_memory" && toolEnabled(name, enabledApps),
  );
}

/**
 * Server tools an external assistant may call through execute, with their apps on: allowed ones,
 * and ones that wait for the owner's approval.
 */
export function externalServerTools(enabledApps: readonly AppId[]): McpToolName[] {
  // SAFETY: Object.keys reads the statically defined registry above.
  return (Object.keys(mcpTools) as McpToolName[]).filter(
    (name) => toolCallPolicy(name, "external") !== "deny" && toolEnabled(name, enabledApps),
  );
}

function toolEnabled(name: McpToolName, enabledApps: readonly AppId[]): boolean {
  if (!toolApps(name).every((app) => appEnabled(enabledApps, app))) return false;
  return (
    !Object.hasOwn(objectConfigurationTools, name) ||
    variantObjectKeys.some((key) =>
      recordTypes[key].apps.every((app) => appEnabled(enabledApps, app)),
    )
  );
}

export function toolApps(name: McpToolName, input?: McpInput<McpToolName>): readonly AppId[] {
  if (Object.hasOwn(sidebarTools, name) && input && "recordType" in input) {
    if (input.recordType) return recordTypes[input.recordType].apps;
  }
  const definition: ToolDefinition = mcpTools[name];
  return definition.requiredApps ?? [];
}
