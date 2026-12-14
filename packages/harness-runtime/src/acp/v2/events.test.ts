import { HarnessError } from "../../errors.ts";
import { acpAuthRequired } from "../api.ts";
import { SessionUpdatesV2, stopResultV2 } from "./events.ts";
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
