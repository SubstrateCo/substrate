import { unreadOpening, unreadRepliesByThread } from "./unread-replies";
import { expect, test } from "bun:test";

test("counts each thread's unread replies", () => {
  expect(unreadRepliesByThread({ opening: [], live: ["a", "b", "a"], opened: [] })).toEqual(
    new Map([
      ["a", 2],
      ["b", 1],
    ]),
  );
});

test("keeps replies unread on opening after the timeline reads past them", () => {
  expect(unreadRepliesByThread({ opening: ["a", "a"], live: [], opened: [] })).toEqual(
    new Map([["a", 2]]),
  );
});

test("an opened thread keeps only replies that arrived after it was read", () => {
  expect(unreadRepliesByThread({ opening: ["a", "a"], live: [], opened: ["a"] })).toEqual(
    new Map<string, number>(),
  );
  expect(unreadRepliesByThread({ opening: ["a", "a"], live: ["a"], opened: ["a"] })).toEqual(
    new Map([["a", 1]]),
  );
});

test("the open thread has no unread mark", () => {
  expect(
    unreadRepliesByThread({ opening: ["a"], live: ["a", "b"], opened: [], openThreadId: "a" }),
  ).toEqual(new Map([["b", 1]]));
});

test("the opening keeps the first unread message after the timeline is read", () => {
  const first = unreadOpening(
    undefined,
    { firstUnreadMessageId: "m1", unreadReplyThreadIds: ["a"] },
    { conversationId: "c", pending: false },
  );
  expect(first.messageId).toBe("m1");
  const later = unreadOpening(
    first.next,
    { firstUnreadMessageId: null, unreadReplyThreadIds: [] },
    { conversationId: "c", pending: false },
  );
  expect([later.messageId, later.unreadReplies.get("a")]).toEqual(["m1", 1]);
});

test("opening a thread clears its badge, and nothing shows before the counts load", () => {
  expect(unreadOpening(undefined, undefined, { conversationId: "c", pending: true }).ready).toBe(
    false,
  );
  const first = unreadOpening(
    undefined,
    { firstUnreadMessageId: null, unreadReplyThreadIds: ["a"] },
    { conversationId: "c", pending: false },
  );
  const opened = unreadOpening(first.next, undefined, {
    conversationId: "c",
    openThreadId: "a",
    pending: false,
  });
  expect(opened.next?.openedThreadIds).toEqual(["a"]);
  expect(opened.unreadReplies.has("a")).toBe(false);
});
