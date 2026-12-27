import { contextTools } from "./context.ts";
import { messagingTools } from "./messaging.ts";
import { expect, test } from "bun:test";

test("channel rename inputs reject invalid names and trim names within the limit", () => {
  const schema = messagingTools.update_channel.input;
  const input = { requestId: crypto.randomUUID(), conversationId: crypto.randomUUID() };
  for (const name of ["", "   ", "a".repeat(81)])
    expect(schema.safeParse({ ...input, name }).success).toBe(false);
  for (const name of ["A", "a".repeat(80)])
    expect(schema.parse({ ...input, name: ` ${name} ` }).name).toBe(name);
});

test("message time windows reject reversed and empty ranges", () => {
  const since = "2026-01-03T00:00:00Z";
  for (const [schema, input] of [
    [messagingTools.read_conversation.input, { conversationId: crypto.randomUUID() }],
    [messagingTools.read_thread.input, { messageId: crypto.randomUUID() }],
    [contextTools.search.input, { query: "launch", type: "message" }],
  ] as const)
    for (const [until, valid] of [
      ["2026-01-04T00:00:00Z", true],
      [since, false],
      ["2026-01-02T00:00:00Z", false],
    ] as const)
      expect(schema.safeParse({ ...input, since, until }).success).toBe(valid);
});

test("message search filters require content matching and message type", () => {
  for (const filter of [{ since: "2026-01-02T00:00:00Z" }, { settled: false }]) {
    for (const scope of [{}, { type: "task" }, { type: "message", match: "name" }])
      expect(
        contextTools.search.input.safeParse({
          query: "launch",
          ...scope,
          ...filter,
        }).success,
      ).toBe(false);
    expect(
      contextTools.search.input.safeParse({
        query: "launch",
        type: "message",
        ...filter,
      }).success,
    ).toBe(true);
  }
});
