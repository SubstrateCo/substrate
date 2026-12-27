import { messagingTools } from "./messaging.ts";
import { fieldValues } from "./shared.ts";
import { expect, test } from "bun:test";

test("messaging batches reject mixed single and batch intent before execution", () => {
  const requestId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const cases = [
    [messagingTools.create_channel.input, { name: "One", channels: [{ name: "Two" }] }],
    [
      messagingTools.update_channel.input,
      { conversationId, name: "One", updates: [{ conversationId, name: "Two" }] },
    ],
    [
      messagingTools.edit_message.input,
      { messageId, body: "One", updates: [{ messageId, body: "Two" }] },
    ],
    [messagingTools.settle_thread.input, { settled: false, threads: [{ messageId }] }],
    [
      messagingTools.move_to_sidebar_section.input,
      { section: null, moves: [{ conversationIds: [conversationId], section: "Work" }] },
    ],
    [
      messagingTools.update_sidebar_section.input,
      { delete: true, updates: [{ section: "Work", name: "Team" }] },
    ],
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
  const renameIds = messagingTools.update_channel.targets.flatMap((target) =>
    fieldValues(rename, target.field),
  );
  expect(renameIds).toEqual([first, second]);
  for (const tool of [messagingTools.edit_message, messagingTools.settle_thread]) {
    const input = {
      updates: [{ messageId: first }, { messageId: second }],
      threads: [{ messageId: first }, { messageId: second }],
    };
    expect(tool.targets.flatMap((target) => fieldValues(input, target.field))).toEqual([
      first,
      second,
    ]);
  }
  const moves = {
    moves: [
      { conversationIds: [first], section: "Work" },
      { conversationIds: [second], section: null },
    ],
  };
  expect(
    messagingTools.move_to_sidebar_section.targets.flatMap((target) =>
      fieldValues(moves, target.field),
    ),
  ).toEqual([first, second]);
  const output = {
    conversationId: first,
    results: [{ conversationId: first }, { conversationId: second }],
  };
  expect(
    new Set(
      messagingTools.create_channel.shows.flatMap((shown) => fieldValues(output, shown.field)),
    ),
  ).toEqual(new Set([first, second]));
});
