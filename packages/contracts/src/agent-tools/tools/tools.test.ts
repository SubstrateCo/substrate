import { localTools } from "./local.ts";
import {
  externalDeniedTools,
  externalDerivedTools,
  externalServerTools,
  leaseTools,
  localToolCall,
  mcpCall,
  mcpTools,
  toolCallPolicy,
  type McpToolName,
} from "./registry.ts";
import { retiredToolHint, retiredTools } from "./retired.ts";
import type { ToolDefinition } from "./shared.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const turn = { turnId: crypto.randomUUID(), attempt: 1 };
const scope = { input: {}, organizationId: "org", agentId: crypto.randomUUID(), turn };

test("delete_records rejects empty, duplicate, oversized, and unsupported batches", () => {
  const schema = mcpTools.delete_records.input;
  const requestId = crypto.randomUUID();
  const id = crypto.randomUUID();
  for (const input of [
    { recordType: "task", recordIds: [] },
    { recordType: "task", recordIds: [id, id] },
    { recordType: "task", recordIds: Array.from({ length: 101 }, () => crypto.randomUUID()) },
    { recordType: "contact", recordIds: [id] },
  ])
    expect(schema.safeParse({ requestId, ...input }).success).toBe(false);
  const recordIds = Array.from({ length: 100 }, () => crypto.randomUUID());
  expect(schema.parse({ requestId, recordType: "task", recordIds }).recordIds).toEqual(recordIds);
});

test("replacement hints direct stale tool calls to current tools", () => {
  for (const [tool, replacement] of Object.entries(retiredTools)) {
    expect(Object.hasOwn(mcpTools, tool)).toBe(false);
    expect(Object.hasOwn(mcpTools, replacement.split(" ")[0]!)).toBe(true);
    expect(retiredToolHint(tool)).toContain(replacement);
  }
  expect(retiredToolHint("list_tasks")).toBeUndefined();
});

test("local tools never reach the server and server calls need a turn", () => {
  expect(mcpCall.safeParse({ ...scope, tool: "get_me" }).success).toBe(true);
  expect(mcpCall.safeParse({ ...scope, tool: "save_handoff" }).success).toBe(false);
  expect(mcpCall.safeParse({ ...scope, tool: "get_me", turn: undefined }).success).toBe(false);
  expect(localToolCall.safeParse({ ...scope, tool: "save_handoff", sessionId: "s" }).success).toBe(
    true,
  );
  expect(localToolCall.safeParse({ ...scope, tool: "get_me", sessionId: "s" }).success).toBe(false);
});

function rejectsUnknownKeys(schema: z.core.$ZodType): boolean {
  if (schema instanceof z.ZodPipe) return rejectsUnknownKeys(schema.in);
  if (schema instanceof z.ZodUnion) return schema.options.every(rejectsUnknownKeys);
  return schema instanceof z.ZodObject && schema.def.catchall?._zod.def.type === "never";
}

test("every tool input rejects unknown keys, so a model cannot supply trusted context", () => {
  const loose = Object.entries(mcpTools)
    .filter(([, tool]) => !rejectsUnknownKeys(tool.input))
    .map(([name]) => name);
  expect(loose).toEqual([]);
});

test("routine tools run on the server; the host handles handoffs and memory", () => {
  for (const name of ["list_scheduled_work", "create_routine"])
    expect(mcpCall.safeParse({ ...scope, tool: name }).success).toBe(true);
  expect(
    Object.entries(mcpTools)
      .filter(([, tool]) => tool.scope === "local")
      .map(([name]) => name)
      .sort(),
  ).toEqual(["forget", "remember", "save_handoff", "search_memory", "update_memory"]);
});

test("helper operations are not exposed", () => {
  for (const name of [
    "start_helper",
    "list_helpers",
    "message_helper",
    "stop_helper",
    "finish_helper",
  ]) {
    expect(name in mcpTools).toBe(false);
    expect(mcpCall.safeParse({ ...scope, tool: name }).success).toBe(false);
  }
});

test("only keeper sessions can update memory", () => {
  const main = leaseTools("main");
  expect(main).toContain("save_handoff");
  expect(main).toContain("remember");
  expect(main).toContain("forget");
  expect(main).not.toContain("update_memory");
  expect(leaseTools("keeper", ["tasks"])).toEqual(["update_memory"]);
});

/**
 * The external policy of every server tool. A new tool fails this test until someone decides how
 * an assistant gets it: at once, after approval, through a derived direct tool, or denied with a
 * reason.
 */
const externalTable = {
  allow: [
    "archive_records",
    "attach_files",
    "create_channels",
    "create_companies",
    "create_contacts",
    "create_custom_tables",
    "create_files",
    "create_folders",
    "create_interfaces",
    "create_projects",
    "create_tasks",
    "describe_interface_components",
    "discover_objects",
    "get_records",
    "list_activity",
    "list_agents",
    "list_assignees",
    "list_calendar_events",
    "list_calendars",
    "list_companies",
    "list_contacts",
    "list_conversations",
    "list_custom_rows",
    "list_custom_tables",
    "list_file_records",
    "list_files",
    "list_inbox_zero",
    "list_interfaces",
    "list_notifications",
    "list_projects",
    "list_related",
    "list_responsible_records",
    "list_sidebar_sections",
    "list_tasks",
    "move_messages",
    "publish_object_configuration",
    "read_conversation",
    "read_file",
    "read_object_configuration",
    "read_thread",
    "remove_message_attachments",
    "request_record_access",
    "search",
    "share_records",
    "update_agent",
    "update_channels",
    "update_companies",
    "update_contacts",
    "update_custom_rows",
    "update_custom_tables",
    "update_file_records",
    "update_interfaces",
    "update_messages",
    "update_projects",
    "update_record_links",
    "update_sidebar_sections",
    "update_tasks",
    "update_threads",
  ],
  approval: ["delete_custom_rows", "delete_records"],
  derived: [
    "create_subscriptions",
    "delete_subscriptions",
    "list_subscriptions",
    "reply",
    "update_subscriptions",
  ],
  denied: [
    "cancel_wake",
    "configure_inbox_zero",
    "create_agent",
    "create_routine",
    "delete_routine",
    "download_file",
    "get_me",
    "list_my_work",
    "list_scheduled_work",
    "preview_interface",
    "update_routine",
    "upload_file",
    "wake_me",
  ],
};

// SAFETY: Object.keys reads the statically defined registry.
const allTools = Object.keys(mcpTools) as McpToolName[];

test("every server tool has one decided external policy", () => {
  const server = allTools.filter((name) => mcpTools[name].scope === "server");
  expect(Object.values(externalTable).flat().toSorted()).toEqual(server.toSorted());
  expect(externalTable.derived).toEqual(externalDerivedTools.toSorted());
  expect(externalTable.denied).toEqual(Object.keys(externalDeniedTools).toSorted());
  for (const policy of ["allow", "approval", "deny"] as const) {
    const expected =
      policy === "deny"
        ? [...externalTable.derived, ...externalTable.denied].toSorted()
        : externalTable[policy];
    expect(expected).toEqual(
      server.filter((name) => toolCallPolicy(name, "external") === policy).toSorted(),
    );
  }
  // Local tools need the home device.
  for (const name of allTools.filter((tool) => Object.hasOwn(localTools, tool)))
    expect(toolCallPolicy(name, "external")).toBe("deny");
});

test("assistants use agent permissions for every shared operation", () => {
  for (const name of allTools) {
    const policy = toolCallPolicy(name, "external");
    if (policy !== "deny") expect(toolCallPolicy(name, "agent")).toBe(policy);
  }
});

test("external server tools follow the policy and leave out tools of disabled apps", () => {
  const withTasks = externalServerTools(["tasks"]);
  expect(withTasks).toContain("create_tasks");
  expect(withTasks).toContain("search");
  expect(withTasks).toContain("request_record_access");
  expect(withTasks).toContain("list_agents");
  expect(withTasks).toContain("update_agent");
  expect(withTasks).not.toContain("create_agent");
  expect(withTasks).toContain("delete_records");
  expect(withTasks.filter((name) => toolCallPolicy(name, "external") === "deny")).toEqual([]);
  expect(externalServerTools([])).not.toContain("create_tasks");
});

test("message and task results from a server without file tools still parse, with no files", () => {
  const id = crypto.randomUUID();
  const author = { id, name: "Ada", type: "human", kind: "owner" };
  const message = { id, author, body: "Hi", createdAt: "2026-11-09T10:00:00.000Z", records: [] };
  const thread = mcpTools.read_thread.output.parse({
    conversationId: id,
    root: message,
    replies: { items: [message], nextCursor: null },
  });
  expect([thread.root.attachments, thread.replies.items[0]!.attachments]).toEqual([[], []]);
  const record = mcpTools.get_records.output.parse({
    recordId: id,
    type: "task",
    title: "Ship it",
    archived: false,
    location: id,
    responsibleActorEntityId: null,
    createdByActorEntityId: id,
    createdAt: "2026-11-09T10:00:00.000Z",
    detail: {
      id,
      title: "Ship it",
      description: "",
      status: "not_started",
      priority: "none",
      labels: [],
      assignee: null,
      dueDate: null,
      project: { id, name: "Launch" },
      parent: null,
      subtaskCount: 0,
      source: null,
      discussionConversationId: null,
      links: [],
      linked: { messages: [], messageCount: 0, records: [], recordCount: 0 },
      createdAt: "2026-11-09T10:00:00.000Z",
      updatedAt: "2026-11-09T10:00:00.000Z",
    },
  });
  if (!("detail" in record) || record.type !== "task") throw new Error("Expected task detail");
  const task = record.detail;
  expect([task.attachments, task.sourceAttachments]).toEqual([[], []]);
});

test("every write with a requestId names what a replay or proposal must check", () => {
  // Their checks are not about records: the owner's own sidebar groups, the agent's
  // wake or subscription, a published message, a new channel.
  const special = [
    "create_agent",
    "update_agent",
    "create_channels",
    "wake_me",
    "delete_subscriptions",
    "upload_file",
    // Configuration replay checks access to the scope through its domain reader.
    "publish_object_configuration",
    // Access requests check the request receipt, not readability of the requested record.
    "request_record_access",
  ];
  const unchecked = Object.entries(mcpTools)
    .filter(([name, tool]: [string, ToolDefinition]) => {
      const fields = z.toJSONSchema(tool.input, { io: "input" }).properties ?? {};
      return (
        !tool.readOnly &&
        "requestId" in fields &&
        !tool.targets?.length &&
        !tool.creates &&
        !special.includes(name)
      );
    })
    .map(([name]) => name);
  expect(unchecked).toEqual([]);
});

test("each targets, creates and shows field starts at a field of the tool's input or output", () => {
  function keys(schema: z.core.$ZodType): string[] {
    if (schema instanceof z.ZodUnion) return schema.options.flatMap(keys);
    if (schema instanceof z.ZodPipe) return keys(schema.in);
    return schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
  }
  const head = (field: string) => field.split(/[.[]/)[0]!;
  const missing: string[] = [];
  // SAFETY: every registry entry is a ToolDefinition; the wider type reads its optional fields.
  for (const [name, tool] of Object.entries(mcpTools) as [string, ToolDefinition][]) {
    const input = keys(tool.input);
    const output = keys(tool.output);
    for (const target of tool.targets ?? [])
      if (!input.includes(head(target.field))) missing.push(`${name}: ${target.field}`);
    for (const field of [tool.creates, ...(tool.shows ?? [])])
      if (field && !output.includes(head(field.field))) missing.push(`${name}: ${field.field}`);
  }
  expect(missing).toEqual([]);
});

test("every tool input is one object with named fields, so every MCP client can show them", () => {
  // A union at the top level has no properties of its own; some clients then offer no fields.
  const hidden = Object.entries(mcpTools)
    .filter(([, tool]) => {
      const schema = z.toJSONSchema(tool.input, { io: "input" });
      return schema.type !== "object" || !schema.properties;
    })
    .map(([name]) => name);
  expect(hidden).toEqual([]);
});
