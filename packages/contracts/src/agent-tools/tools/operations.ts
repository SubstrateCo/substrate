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
import { inboxZeroTools } from "./inbox-zero.ts";
import { labelTools } from "./labels.ts";
import { objectConfigurationTools } from "./object-configuration.ts";
import { objectTools } from "./objects.ts";
import { recordTools } from "./records.ts";
import { mcpTools, toolApps, toolBatches, type McpToolName } from "./registry.ts";
import type { ToolDefinition } from "./shared.ts";
import { sidebarTools } from "./sidebar.ts";

/** Only domain-specific entry points belong here. Lifecycle support comes from the record registry. */
const commands = {
  label: {
    list: "list_labels",
    create: "create_labels",
    update: "update_labels",
    apply: "update_record_labels",
  },
  task: { list: "list_tasks", create: "create_tasks", update: "update_tasks" },
  project: { list: "list_projects", create: "create_projects", update: "update_projects" },
  company: { list: "list_companies", create: "create_companies", update: "update_companies" },
  contact: {
    list: "list_contacts",
    create: "create_contacts",
    update: "update_contacts",
    detail: "update_contacts",
    affiliate: "update_contacts",
    disaffiliate: "update_contacts",
  },
  table: {
    list: "list_custom_tables",
    create: "create_custom_tables",
    update: "update_custom_tables",
  },
  table_row: {
    list: "list_custom_rows",
    create: "update_custom_rows",
    update: "update_custom_rows",
    apply: "update_custom_rows",
    delete: "delete_custom_rows",
  },
  file: { list: "list_file_records", create: "create_files", update: "update_file_records" },
  file_folder: {
    list: "list_file_records",
    create: "create_folders",
    update: "update_file_records",
  },
  calendar: { list: "list_calendars" },
  calendar_event: { list: "list_calendar_events" },
  interface: {
    preview: "preview_interface",
    components: "describe_interface_components",
    list: "list_interfaces",
    create: "create_interfaces",
    update: "update_interfaces",
  },
  channel: { list: "list_conversations", create: "create_channels", update: "update_channels" },
} as const satisfies Record<Exclude<EntityType, "actor">, Record<string, McpToolName>>;

function category(name: McpToolName) {
  if (
    [contextTools, inboxZeroTools, labelTools, recordTools, objectTools, sidebarTools].some(
      (tools) => Object.hasOwn(tools, name),
    )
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
  function register(labels: string[], actions: ReadonlyMap<string, McpToolName>) {
    const operations = [...actions].flatMap(([action, name]) => {
      if (!available.has(name)) return [];
      const tool: ToolDefinition = mcpTools[name];
      const batch = toolBatches[name];
      return [
        {
          action,
          name,
          ...(batch && { batchLimit: batch.limit }),
          ...(tool.approval && { approval: tool.approval }),
        },
      ];
    });
    for (const label of labels) subjects.set(label.toLowerCase(), operations);
  }
  register(
    ["message", "messages"],
    new Map<string, McpToolName>([
      ["search", "search"],
      ["update", "update_messages"],
      ["move", "move_messages"],
    ]),
  );
  register(
    ["thread", "threads"],
    new Map<string, McpToolName>([
      ["get", "read_thread"],
      ["update", "update_threads"],
      ["settle", "update_threads"],
    ]),
  );
  register(
    ["inbox zero", "personal queue"],
    new Map<string, McpToolName>([
      ["list", "list_inbox_zero"],
      ["configure", "configure_inbox_zero"],
    ]),
  );
  register(
    ["subscription", "subscriptions"],
    new Map<string, McpToolName>([
      ["list", "list_subscriptions"],
      ["create", "create_subscriptions"],
      ["update", "update_subscriptions"],
      ["delete", "delete_subscriptions"],
    ]),
  );
  register(
    ["sidebar section", "sidebar sections"],
    new Map<string, McpToolName>([
      ["list", "list_sidebar_sections"],
      ["move", "update_sidebar_sections"],
      ["update", "update_sidebar_sections"],
      ["delete", "update_sidebar_sections"],
    ]),
  );
  register(
    ["message attachment", "message attachments"],
    new Map<string, McpToolName>([
      ["list", "list_files"],
      ["delete", "remove_message_attachments"],
    ]),
  );
  register(
    ["table action", "table actions"],
    new Map<string, McpToolName>([["apply", "update_custom_rows"]]),
  );
  for (const type of entityTypes) {
    if (type === "actor") continue;
    const record: RecordType = recordTypes[type];
    const actions = new Map<string, McpToolName>(Object.entries(commands[type]));
    actions.set("get", "get_records");
    actions.set("activity", "list_activity");
    if (record.search) actions.set("search", "search");
    if (record.archive) actions.set("archive", "archive_records");
    if (record.delete) actions.set("delete", "delete_records");
    if (record.share) actions.set("share", "share_records");
    if (record.sidebar) {
      actions.set("groups", "list_sidebar_sections");
      actions.set("group", "update_sidebar_sections");
    }
    if (record.attach) actions.set("attach", "attach_files");
    if (record.responsible) actions.set("assigned", "list_responsible_records");
    if (record.context) {
      actions.set("related", "list_related");
      actions.set("link", "update_record_links");
      actions.set("unlink", "update_record_links");
    }
    if (record.variants) {
      actions.set("configuration", "read_object_configuration");
      actions.set("configure", "publish_object_configuration");
    }
    const enabled = record.apps.every((app) => apps.has(app));
    const labels = [type, type.replaceAll("_", " "), record.label, record.plural];
    if (type === "table_row") labels.push("row", "rows", "custom rows", "custom table rows");
    register(labels, enabled ? actions : new Map<string, McpToolName>());
  }
  return {
    categories,
    subjects,
    defaultCategory: "workspace",
    featured: [
      "search",
      "get_records",
      "list_related",
      "list_activity",
      "list_responsible_records",
    ] satisfies McpToolName[],
  };
}
