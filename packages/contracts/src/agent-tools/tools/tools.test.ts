import {
  externalServerTools,
  leaseTools,
  localToolCall,
  mcpCall,
  mcpTools,
  toolCallPolicy,
} from "./registry.ts";
import { retiredToolHint, retiredTools } from "./retired.ts";
import type { ToolDefinition } from "./shared.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const turn = { turnId: crypto.randomUUID(), attempt: 1 };
const scope = { input: {}, organizationId: "org", agentId: crypto.randomUUID(), turn };

test("retired mail tools are not accepted by either tool endpoint", () => {
  for (const tool of ["search_inbox", "read_inbox_message"]) {
    expect(mcpCall.safeParse({ ...scope, tool }).success).toBe(false);
    expect(localToolCall.safeParse({ ...scope, tool, sessionId: "s" }).success).toBe(false);
    expect(leaseTools("main", ["tasks", "crm"])).not.toContain(tool);
  }
});

test("a retired tool is gone from both endpoints, and its hint names a current tool", () => {
  for (const [tool, replacement] of Object.entries(retiredTools)) {
    expect(mcpCall.safeParse({ ...scope, tool }).success).toBe(false);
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
  for (const name of ["list_routines", "create_routine"])
    expect(mcpCall.safeParse({ ...scope, tool: name }).success).toBe(true);
  expect(
    Object.entries(mcpTools)
      .filter(([, tool]) => tool.scope === "local")
      .map(([name]) => name)
      .sort(),
  ).toEqual(["forget", "remember", "save_handoff", "update_memory"]);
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
  expect(leaseTools("keeper", ["tasks", "crm"])).toEqual(["update_memory"]);
});

test("external assistants cannot call device, own-work, approval or turn-bound tools", () => {
  for (const tool of [
    "save_handoff",
    "remember",
    "wake_me",
    "subscribe",
    "move_messages",
    "share_record",
    "get_me",
    "reply",
    "upload_file",
    "download_file",
    "create_channel",
  ] as const)
    expect(toolCallPolicy(tool, "external")).toBe("deny");
});

test("external assistants call plain reads and writes at once", () => {
  for (const tool of ["search", "read_thread", "create_task", "create_contact"] as const)
    expect(toolCallPolicy(tool, "external")).toBe("allow");
});

test("external assistants propose the calls that wait for the owner, as agents do", () => {
  for (const tool of ["delete_records", "delete_table_rows"] as const)
    expect(toolCallPolicy(tool, "external")).toBe("approval");
});

test("external server tools follow the policy and leave out tools of disabled apps", () => {
  const withTasks = externalServerTools(["tasks"]);
  expect(withTasks).toContain("create_task");
  expect(withTasks).toContain("search");
  expect(withTasks).toContain("delete_records");
  expect(withTasks.filter((name) => toolCallPolicy(name, "external") === "deny")).toEqual([]);
  expect(externalServerTools([])).not.toContain("create_task");
});

test("tools reject reversed windows and empty changes", () => {
  expect(
    mcpTools.read_conversation.input.safeParse({
      conversationId: crypto.randomUUID(),
      since: "2026-11-08T00:00:00Z",
      until: "2026-11-07T00:00:00Z",
    }).success,
  ).toBe(false);
  expect(
    mcpTools.update_task.input.safeParse({ taskId: crypto.randomUUID(), changes: {} }).success,
  ).toBe(false);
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
  const record = mcpTools.get_record.output.parse({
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
  if (record.type !== "task") throw new Error("Expected task detail");
  const task = record.detail;
  expect([task.attachments, task.sourceAttachments]).toEqual([[], []]);
});

test("every write with a requestId names what a replay or proposal must check", () => {
  // Their checks are not about records: a setting, the owner's own sidebar groups, the agent's
  // wake or subscription, a published message, a new channel.
  const special = [
    "create_channel",
    "update_crm_settings",
    "update_sidebar_section",
    "wake_me",
    "update_subscription",
    "unsubscribe",
    "reply",
    "upload_file",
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
  const keys = (schema: z.core.$ZodType) =>
    schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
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
