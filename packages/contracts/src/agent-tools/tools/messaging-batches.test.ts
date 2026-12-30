import { messagingTools } from "./messaging.ts";
import { fieldValues } from "./shared.ts";
import { sidebarTools } from "./sidebar.ts";
import { expect, test } from "bun:test";

test("channel updates require a change for each single or batch item", () => {
  const requestId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const schema = messagingTools.update_channels.input;
  for (const item of [
    { conversationId, name: "Launch" },
    { conversationId, private: false },
    { conversationId, name: "Launch", private: false },
  ]) {
    expect(schema.safeParse({ requestId, ...item }).success).toBe(true);
    expect(schema.safeParse({ requestId, updates: [item] }).success).toBe(true);
  }
  for (const input of [
    { conversationId },
    { updates: [{ conversationId, name: "Launch" }, { conversationId }] },
  ]) {
    const result = schema.safeParse({ requestId, ...input });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues.some((issue) => issue.message.includes("Supply name"))).toBe(true);
  }
});

test("messaging batches reject mixed single and batch intent before execution", () => {
  const requestId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const cases = [
    [messagingTools.create_channels.input, { name: "One", records: [{ name: "Two" }] }],
    [
      messagingTools.update_channels.input,
      { conversationId, name: "One", updates: [{ conversationId, name: "Two" }] },
    ],
    [
      messagingTools.update_messages.input,
      { messageId, body: "One", updates: [{ messageId, body: "Two" }] },
    ],
    [messagingTools.update_threads.input, { settled: false, updates: [{ messageId }] }],
  ] as const;
  for (const [schema, input] of cases) {
    const [field, items] = Object.entries(input).find(([, value]) => Array.isArray(value))!;
    expect(schema.safeParse({ requestId, [field]: items }).success).toBe(true);
    const parsed = schema.safeParse({ requestId, ...input });
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(parsed.error.issues.some((issue) => issue.message.includes("not both"))).toBe(true);
  }
});

test("messaging batches retain every nested replay target and created channel", () => {
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const rename = {
    updates: [
      { conversationId: first, name: "One" },
      { conversationId: second, name: "Two" },
    ],
  };
  const renameIds = messagingTools.update_channels.targets.flatMap((target) =>
    fieldValues(rename, target.field),
  );
  expect(renameIds).toEqual([first, second]);
  for (const tool of [messagingTools.update_messages, messagingTools.update_threads]) {
    const input = {
      updates: [{ messageId: first }, { messageId: second }],
    };
    expect(tool.targets.flatMap((target) => fieldValues(input, target.field))).toEqual([
      first,
      second,
    ]);
  }
  const moves = {
    updates: [
      { conversationIds: [first], section: "Work" },
      { conversationIds: [second], section: null },
    ],
  };
  expect(
    sidebarTools.update_sidebar_sections.targets.flatMap((target) =>
      fieldValues(moves, target.field),
    ),
  ).toEqual([first, second]);
  const output = {
    records: [{ conversationId: first }, { conversationId: second }],
  };
  expect(
    new Set(
      messagingTools.create_channels.shows.flatMap((shown) => fieldValues(output, shown.field)),
    ),
  ).toEqual(new Set([first, second]));
});
