import { messageURL } from "./links";
import { expect, test } from "bun:test";

test("a message link opens the web page with the workspace, conversation and message", () => {
  const url = new URL(messageURL("org", "conversation", "message", "https://app.example.test/x"));
  expect(url.origin + url.pathname).toBe("https://app.example.test/messages");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    workspaceId: "org",
    conversationId: "conversation",
    messageId: "message",
  });
});

test("a web address with credentials is refused rather than copied", () => {
  expect(() => messageURL("org", "c", undefined, "https://user:secret@example.test")).toThrow();
});
