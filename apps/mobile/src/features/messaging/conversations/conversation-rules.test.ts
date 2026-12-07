import type { Conversation } from "../types";
import { sidebarConversations } from "./conversation-rules";
import { describe, expect, test } from "bun:test";

function conversation(overrides: Partial<Conversation>): Conversation {
  // SAFETY: tests set only the fields these rules read.
  return {
    id: "c",
    organizationId: "org",
    kind: "channel",
    name: "general",
    private: false,
    createdBy: "owner",
    joined: true,
    partner: false,
    subject: null,
    canManage: true,
    members: [],
    ...overrides,
  } as Conversation;
}

describe("conversation rules", () => {
  test("the list shows joined conversations with their counts and skips record discussions", () => {
    const rows = sidebarConversations(
      [
        conversation({ id: "a" }),
        conversation({ id: "c", kind: "dm" }),
        conversation({ id: "d", joined: false }),
        conversation({
          id: "e",
          kind: "discussion",
          subject: { entityType: "task", entityId: "t", location: "p", title: "Task" },
        }),
      ],
      [{ conversationId: "c", unreadCount: 2, mentionCount: 1, badgeCount: 1 }],
    );
    expect(rows.map((row) => [row.id, row.unreadCount, row.badgeCount])).toEqual([
      ["a", 0, 0],
      ["c", 2, 1],
    ]);
  });

  test("a hidden conversation returns with unread messages, or while it is open", () => {
    const hidden = conversation({ id: "h", kind: "dm", sidebarHidden: true });
    expect(sidebarConversations([hidden])).toEqual([]);
    expect(sidebarConversations([hidden], [], "h").map((row) => row.id)).toEqual(["h"]);
    const unread = [{ conversationId: "h", unreadCount: 1, mentionCount: 0, badgeCount: 1 }];
    expect(sidebarConversations([hidden], unread).map((row) => row.id)).toEqual(["h"]);
  });
});
