import { messageThreadId } from "./message-navigation";
import { expect, test } from "bun:test";

test("notification navigation waits for resolution and leaves standalone messages in chat", () => {
  expect(messageThreadId("root", "auto", undefined)).toBeUndefined();
  expect(
    messageThreadId("root", "auto", {
      message: { threadId: null },
      root: { replyCount: 0 },
    }),
  ).toBeUndefined();
});

test("one reply is enough to open a notification's existing thread", () => {
  expect(
    messageThreadId("root", "auto", {
      message: { threadId: null },
      root: { replyCount: 1 },
    }),
  ).toBe("root");
});

test("a reply stays the navigation target even when its own reply count is zero", () => {
  expect(
    messageThreadId("reply", "auto", {
      message: { threadId: "root" },
      root: { replyCount: 1 },
    }),
  ).toBe("reply");
});

test("explicit thread navigation can open an empty thread before target resolution", () => {
  expect(messageThreadId("root", undefined, undefined)).toBe("root");
});
