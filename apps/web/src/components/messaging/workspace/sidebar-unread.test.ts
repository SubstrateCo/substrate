import { withUnreadCounts } from "./sidebar-unread";
import type { Conversation } from "@/lib/messaging/conversations";
import { expect, test } from "bun:test";

// SAFETY: withUnreadCounts reads only a conversation's ID and copies the rest unchanged.
const conversations = Array.from(
  { length: 100 },
  (_, index) => ({ id: `c${index}`, kind: "channel", name: `Channel ${index}` }) as Conversation,
);
const unread = (counts: Record<string, number>) =>
  Object.entries(counts).map(([conversationId, count]) => ({
    conversationId,
    unreadCount: count,
    mentionCount: 0,
    badgeCount: count,
  }));

test("a new message in one conversation gives one sidebar row a new object, not all of them", () => {
  const before = withUnreadCounts(conversations, unread({ c1: 2, c7: 1 }));
  // Every refetch of the counts returns new row objects; only c7's counts changed.
  const after = withUnreadCounts(conversations, unread({ c1: 2, c7: 2 }));
  const changed = after.filter((row, index) => row !== before[index]);
  expect(changed.map((row) => row.id)).toEqual(["c7"]);
  expect(after[7]).toMatchObject({ id: "c7", unreadCount: 2, badgeCount: 2 });
  expect(after[1]).toMatchObject({ id: "c1", unreadCount: 2 });
  expect(after[2]).toMatchObject({ id: "c2", unreadCount: 0, mentionCount: 0, badgeCount: 0 });
});

test("a changed conversation record gets a new row even when its counts stay", () => {
  const before = withUnreadCounts(conversations, unread({ c3: 1 }));
  const renamed = conversations.map((conversation) =>
    conversation.id === "c3" ? { ...conversation, name: "Renamed" } : conversation,
  );
  const after = withUnreadCounts(renamed, unread({ c3: 1 }));
  expect(after[3]).not.toBe(before[3]);
  expect(after[3]).toMatchObject({ name: "Renamed", unreadCount: 1 });
  expect(after.filter((row, index) => row !== before[index])).toHaveLength(1);
});
