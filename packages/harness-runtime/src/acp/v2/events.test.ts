import { HarnessError } from "../../errors.ts";
import { acpAuthRequired } from "../api.ts";
import { progressMaxCharacters } from "../progress.ts";
import { childUpdateV2, SessionUpdatesV2, stopResultV2 } from "./events.ts";
import { expect, test } from "bun:test";

test("usage patches preserve omitted counts and clear null counts across turns", () => {
  const updates = new SessionUpdatesV2();
  const sessionUpdate = "usage_update";
  updates.reduce({ sessionUpdate, used: 10, size: 100 });
  updates.endTurn();
  expect(updates.reduce({ sessionUpdate, used: 0 })).toEqual({ type: "usage", used: 0, size: 100 });
  expect(updates.reduce({ sessionUpdate, size: null })).toEqual({ type: "usage", used: 0 });
  expect(updates.reduce({ sessionUpdate, cost: null })).toBeUndefined();
});

test("compaction patches keep completed work closed until an explicit status reset", () => {
  const updates = new SessionUpdatesV2();
  const patch = { sessionUpdate: "compaction_update", compactionId: "a" } as const;
  expect(updates.reduce(patch)).toMatchObject({ status: "in_progress" });
  updates.reduce({ ...patch, status: "completed" });
  expect(updates.reduce({ ...patch, summary: [] })).toBeUndefined();
  expect(updates.reduce({ ...patch, status: null })).toMatchObject({ status: "in_progress" });
});

test("unknown tool statuses leave progress unchanged while null resets it", () => {
  const updates = new SessionUpdatesV2();
  const tool = { sessionUpdate: "tool_call_update", toolCallId: "tool" } as const;
  expect(updates.reduce(tool)).toMatchObject({ status: "pending" });
  expect(updates.reduce({ ...tool, status: "paused" })).toMatchObject({ status: "paused" });
  const future = { ...tool, status: "future_status" };
  expect(updates.reduce(future)).toEqual({ type: "tool", toolCallId: "tool", created: false });
  expect(childUpdateV2(future)).toMatchObject({ status: undefined });
  expect(updates.reduce({ ...tool, status: null })).toMatchObject({ status: "pending" });
  expect(childUpdateV2({ ...tool, status: null })).toMatchObject({ status: "pending" });
});

test("late tool and compaction patches preserve identity and omitted fields across turns", () => {
  const updates = new SessionUpdatesV2();
  const tool = { sessionUpdate: "tool_call_update", toolCallId: "tool" } as const;
  const compaction = { sessionUpdate: "compaction_update", compactionId: "compact" } as const;
  expect(updates.reduce({ ...tool, status: "completed" })).toMatchObject({
    created: true,
    status: "completed",
  });
  updates.reduce({ ...compaction, status: "failed", error: "failure details" });
  updates.endTurn();
  expect(updates.reduce({ ...tool, title: "late title" })).toEqual({
    type: "tool",
    toolCallId: "tool",
    created: false,
    title: "late title",
  });
  expect(updates.reduce({ ...compaction, status: "completed" })).toMatchObject({
    status: "completed",
    error: "failure details",
  });
  updates.endTurn();
  expect(updates.reduce({ ...compaction, error: null })).toMatchObject({
    status: "completed",
    error: null,
  });
  expect(updates.reduce({ ...compaction, status: null })).toMatchObject({
    status: "in_progress",
    error: null,
  });
});

test("an auth error in the final idle state requires native sign-in", () => {
  const cause = { code: -32000, message: "Authentication required" };
  const result = stopResultV2({ stopReason: "error", error: cause });
  expect(result).toBeInstanceOf(HarnessError);
  expect(result).toMatchObject({
    code: acpAuthRequired,
    message: "Sign in to the agent first.",
    cause,
  });
});

test("final idle metadata supplies the actual model", () => {
  expect(
    stopResultV2({
      stopReason: "end_turn",
      _meta: {
        quota: {
          model_usage: [
            { model: "claude-sonnet-5", token_count: { inputTokens: 10, outputTokens: 2 } },
          ],
        },
      },
    }),
  ).toEqual({
    stopReason: "end_turn",
    usage: {
      model: "claude-sonnet-5",
      modelUsage: [{ model: "claude-sonnet-5", inputTokens: 10, outputTokens: 2 }],
    },
  });
});

test("other final-state errors keep their message and use the native request code", () => {
  const cause = { code: -32603, message: "Provider unavailable" };
  expect(stopResultV2({ stopReason: "error", error: cause })).toMatchObject({
    code: "native-request",
    message: "Provider unavailable",
  });
});

test("a final-state error without details uses the fallback message", () => {
  for (const error of [undefined, null]) {
    expect(stopResultV2({ stopReason: "error", error })).toMatchObject({
      code: "native-request",
      message: "The agent turn failed.",
    });
  }
});

test("omitted message content preserves the text already shown", () => {
  const updates = new SessionUpdatesV2();
  expect(
    updates.reduce({
      sessionUpdate: "agent_message",
      messageId: "message-a",
      content: [{ type: "text", text: "Hello" }],
    }),
  ).toEqual({ type: "text", messageId: "message-a", text: "Hello" });
  expect(
    updates.reduce({ sessionUpdate: "agent_message", messageId: "message-a" }),
  ).toBeUndefined();
  expect(
    updates.reduce({
      sessionUpdate: "agent_message",
      messageId: "message-a",
      content: [{ type: "text", text: "Hello again" }],
    }),
  ).toEqual({ type: "text", messageId: "message-a", text: " again" });
});

test("null and empty message content reset the append-only baseline", () => {
  for (const content of [null, []]) {
    const updates = new SessionUpdatesV2();
    updates.reduce({
      sessionUpdate: "agent_message",
      messageId: "message-a",
      content: [{ type: "text", text: "Before" }],
    });
    expect(
      updates.reduce({ sessionUpdate: "agent_message", messageId: "message-a", content }),
    ).toBeUndefined();
    expect(
      updates.reduce({
        sessionUpdate: "agent_message",
        messageId: "message-a",
        content: [{ type: "text", text: "After" }],
      }),
    ).toEqual({ type: "text", messageId: "message-a", text: "After" });
  }
});

const toolPatch = { sessionUpdate: "tool_call_update", toolCallId: "t" } as const;
const toolContent = (text: string) => ({
  type: "content" as const,
  content: { type: "text" as const, text },
});
const toolChunk = (text: string) => ({
  sessionUpdate: "tool_call_content_chunk" as const,
  toolCallId: "t",
  content: toolContent(text),
});

test("tool updates extract content once for the summary and streamed baseline", () => {
  for (const count of [1, 8]) {
    const updates = new SessionUpdatesV2();
    let reads = 0;
    const content = Array.from({ length: count }, () => toolContent("word "));
    content.forEach((item, index) => {
      Object.defineProperty(content, index, {
        get() {
          reads++;
          return item;
        },
      });
    });
    expect(updates.reduce({ ...toolPatch, content })).toMatchObject({
      created: true,
      summary: "word ".repeat(count).trim(),
    });
    // Budget includes SDK validation plus one extraction for both consumers.
    expect(reads).toBeLessThanOrEqual(count * 2);
    expect(updates.reduce(toolChunk("done"))).toMatchObject({
      created: false,
      summary: `${"word ".repeat(count)}done`,
    });
  }
});

test("tool content patches preserve omitted baselines and clear null or empty content", () => {
  for (const content of [null, []]) {
    const updates = new SessionUpdatesV2();
    updates.reduce({ ...toolPatch, content: [toolContent("Before ")] });
    expect(updates.reduce(toolPatch)).toEqual({ type: "tool", toolCallId: "t", created: false });
    expect(updates.reduce(toolChunk("after"))).toMatchObject({ summary: "Before after" });
    expect(updates.reduce({ ...toolPatch, content })).toMatchObject({ summary: null });
    expect(updates.reduce(toolChunk("Replacement"))).toMatchObject({ summary: "Replacement" });
  }
});

test("tool summaries use full replacement text but keep streamed baselines bounded", () => {
  const updates = new SessionUpdatesV2();
  const text = `${" ".repeat(progressMaxCharacters + 1)}Visible result`;
  expect(updates.reduce({ ...toolPatch, content: [toolContent(text)] })).toMatchObject({
    summary: "Visible result",
  });
  expect(updates.reduce(toolChunk("ignored beyond buffer"))).toBeUndefined();
  const long = toolContent("x".repeat(progressMaxCharacters + 10));
  expect(updates.reduce({ ...toolPatch, content: [long] })).toMatchObject({
    summary: `${"x".repeat(progressMaxCharacters - 1)}…`,
  });
});

test("parent and child plans share item, markdown, and removal behavior", () => {
  const updates = new SessionUpdatesV2();
  for (const reduce of [updates.reduce.bind(updates), childUpdateV2]) {
    expect(
      reduce({
        sessionUpdate: "plan_update",
        plan: {
          type: "items",
          planId: "p",
          entries: [{ content: " Do  work ", priority: "high", status: "in_progress" }],
        },
      }),
    ).toEqual({
      type: "plan",
      plan: { id: "p", steps: [{ text: "Do work", status: "in_progress" }] },
    });
    expect(
      reduce({
        sessionUpdate: "plan_update",
        plan: { type: "markdown", planId: "p", content: "Summary\n\nDetails" },
      }),
    ).toEqual({ type: "plan", plan: { id: "p", summary: "Summary", steps: [] } });
    expect(reduce({ sessionUpdate: "plan_removed", planId: "p" })).toEqual({
      type: "plan",
      plan: { id: "p", steps: [] },
    });
  }
});
