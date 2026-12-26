import type { DiscoveryCatalog, Operation } from "../../harness-runtime/mcp/discovery.ts";
import {
  entityTypes,
  recordTypes,
  type EntityType,
  type RecordType,
} from "../../records/registry.ts";
import { agentWorkTools } from "./agent-work.ts";
import { agentTools } from "./agents.ts";
import { contextTools } from "./context.ts";
import { objectConfigurationTools } from "./object-configuration.ts";
import { objectTools } from "./objects.ts";
import { maxRecordBatch } from "./record-batch.ts";
import { recordTools } from "./records.ts";
import { isRecordBatch, mcpTools, toolApps, type McpToolName } from "./registry.ts";
import type { ToolDefinition } from "./shared.ts";

/** Only domain-specific entry points belong here. Lifecycle support comes from the record registry. */
const commands = {
  task: { list: "list_tasks", create: "create_tasks", update: "update_tasks" },
  project: { list: "list_projects", create: "create_projects", update: "update_projects" },
  company: { list: "list_companies", create: "create_companies", update: "update_companies" },
  contact: {
    list: "list_contacts",
    create: "create_contacts",
    update: "update_contacts",
    detail: "change_contact_detail",
    affiliate: "set_contact_affiliation",
    disaffiliate: "remove_contact_affiliation",
  },
  table: {
    list: "list_custom_tables",
    create: "create_custom_table",
    update: "configure_custom_table",
  },
  table_row: {
    list: "query_custom_rows",
    create: "mutate_custom_rows",
    update: "mutate_custom_rows",
    delete: "delete_custom_rows",
  },
  file: { list: "list_file_records", create: "save_file", update: "update_file_record" },
  file_folder: { list: "list_file_records", create: "create_folder", update: "update_file_record" },
  calendar: { list: "list_calendars" },
  calendar_event: { list: "list_calendar_events" },
  interface: {
    preview: "preview_interface",
    components: "describe_interface_components",
    list: "list_interfaces",
    create: "create_interface",
    update: "update_interface",
  },
  channel: { list: "list_conversations", create: "create_channel", update: "update_channel" },
} as const satisfies Record<Exclude<EntityType, "actor">, Record<string, McpToolName>>;

function category(name: McpToolName) {
  if (
    Object.hasOwn(contextTools, name) ||
    Object.hasOwn(recordTools, name) ||
    Object.hasOwn(objectTools, name)
  )
    return "workspace";
  if (Object.hasOwn(objectConfigurationTools, name)) return "configuration";
  if (
    Object.hasOwn(agentWorkTools, name) ||
    Object.hasOwn(agentTools, name) ||
    mcpTools[name].scope === "local"
  )
    return "runtime";
  return "app";
}

/** A session's supported commands. Membership never authorizes a record or a field. */
export function operationCatalog(names: readonly string[]): DiscoveryCatalog {
  const available = new Set(names);
  const categories = new Map<string, string>();
  const apps = new Set<string>();
  for (const name of names) {
    if (!Object.hasOwn(mcpTools, name)) continue;
    // SAFETY: only registry keys have tool metadata.
    const key = name as McpToolName;
    categories.set(name, category(key));
    for (const app of toolApps(key)) apps.add(app);
  }
  const subjects = new Map<string, Operation[]>();
  for (const type of entityTypes) {
    if (type === "actor") continue;
    const record: RecordType = recordTypes[type];
    const actions = new Map<string, McpToolName>(Object.entries(commands[type]));
    actions.set("get", "get_record");
    actions.set("activity", "list_activity");
    if (record.search) actions.set("search", "search");
    if (record.archive) actions.set("archive", "archive_records");
    if (record.delete) actions.set("delete", "delete_records");
    if (record.share) actions.set("share", "share_record");
    if (record.attach) actions.set("attach", "attach_file");
    if (record.responsible) actions.set("assigned", "list_responsible_records");
    if (record.context) {
      actions.set("related", "list_related");
      actions.set("link", "link_records");
      actions.set("unlink", "unlink_records");
    }
    if (record.variants) {
      actions.set("configuration", "read_object_configuration");
      actions.set("configure", "publish_object_configuration");
    }
    const enabled = record.apps.every((app) => apps.has(app));
    const operations = [...actions].flatMap(([action, name]) => {
      if (!enabled || !available.has(name)) return [];
      const tool: ToolDefinition = mcpTools[name];
      const batch =
        isRecordBatch(name) || name === "mutate_custom_rows" || name === "delete_custom_rows";
      return [
        {
          action,
          name,
          ...(batch && { batchLimit: maxRecordBatch }),
          ...(tool.approval && { approval: tool.approval }),
        },
      ];
    });
    for (const label of [type, type.replaceAll("_", " "), record.label, record.plural])
      subjects.set(label.toLowerCase(), operations);
  }
  return {
    categories,
    subjects,
    defaultCategory: "workspace",
    featured: [
      "search",
      "get_record",
      "list_related",
      "list_activity",
      "list_responsible_records",
    ] satisfies McpToolName[],
  };
}
