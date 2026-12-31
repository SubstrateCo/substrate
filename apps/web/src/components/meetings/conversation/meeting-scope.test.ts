import { sameMeetingScope } from "./meeting-scope";
import { expect, test } from "bun:test";

test("a live call cannot switch to another thread in the same conversation", () => {
  const conversation = { organizationId: "workspace", conversationId: "conversation" };
  const thread = { ...conversation, threadId: "thread" };
  expect(sameMeetingScope(conversation, thread)).toBe(false);
  expect(sameMeetingScope(thread, { ...thread, threadId: "other" })).toBe(false);
  expect(sameMeetingScope(thread, { ...thread })).toBe(true);
  expect(sameMeetingScope(thread, { ...thread, organizationId: "other" })).toBe(false);
});
