import { sameMeetingScope, threadMeetingTarget } from "./meeting-scope";
import { expect, test } from "bun:test";

test("a live call cannot switch to another thread in the same conversation", () => {
  const conversation = { organizationId: "workspace", conversationId: "conversation" };
  const thread = { ...conversation, threadId: "thread" };
  expect(sameMeetingScope(conversation, thread)).toBe(false);
  expect(sameMeetingScope(thread, { ...thread, threadId: "other" })).toBe(false);
  expect(sameMeetingScope(thread, { ...thread })).toBe(true);
  expect(sameMeetingScope(thread, { ...thread, organizationId: "other" })).toBe(false);
});

test("generated call roots keep their source scope and fence active joins", () => {
  const meeting = {
    id: "call",
    threadId: "chat-root",
    startedAt: "2026-12-03T10:00:00Z",
    endedAt: null,
    participantCount: 2,
  };
  expect(threadMeetingTarget({ id: "chat-root", meeting })).toEqual({
    threadId: undefined,
    callId: "call",
  });
  expect(
    threadMeetingTarget({
      id: "chat-root",
      meeting: { ...meeting, scopeThreadId: "source-thread" },
    }),
  ).toEqual({ threadId: "source-thread", callId: "call" });
  expect(
    threadMeetingTarget({
      id: "chat-root",
      meeting: { ...meeting, endedAt: "2026-12-03T10:05:00Z" },
    }),
  ).toEqual({ threadId: undefined, callId: undefined });
  expect(threadMeetingTarget({ id: "ordinary-root" })).toEqual({
    threadId: "ordinary-root",
    callId: undefined,
  });
});
