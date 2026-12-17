import { contextTools } from "./context.ts";
import { messagingTools } from "./messaging.ts";
import { expect, test } from "bun:test";

test("message time windows reject reversed and empty ranges", () => {
  const since = "2026-01-03T00:00:00Z";
  const until = "2026-01-04T00:00:00Z";
  expect(
    messagingTools.read_conversation.input.safeParse({
      conversationId: crypto.randomUUID(),
      since,
      until,
    }).success,
  ).toBe(true);
  expect(
    messagingTools.read_thread.input.safeParse({
      messageId: crypto.randomUUID(),
      since,
      until,
    }).success,
  ).toBe(true);
  expect(
    contextTools.search.input.safeParse({
      query: "launch",
      type: "message",
      since,
      until,
    }).success,
  ).toBe(true);
  for (const until of [since, "2026-01-02T00:00:00Z"]) {
    expect(
      messagingTools.read_conversation.input.safeParse({
        conversationId: crypto.randomUUID(),
        since,
        until,
      }).success,
    ).toBe(false);
    expect(
      messagingTools.read_thread.input.safeParse({
        messageId: crypto.randomUUID(),
        since,
        until,
      }).success,
    ).toBe(false);
    expect(
      contextTools.search.input.safeParse({
        query: "launch",
        type: "message",
        since,
        until,
      }).success,
    ).toBe(false);
  }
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
