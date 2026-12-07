import {
  recentConversations,
  shownInSidebar,
  sidebarGroups,
  visitConversation,
} from "./sidebar-rows";
import { describe, expect, it, test } from "bun:test";

describe("hidden conversations", () => {
  const hidden = { id: "dm", sidebarHidden: true, unreadCount: 0 };

  it("leaves a read hidden conversation out of the sidebar", () => {
    expect(shownInSidebar(hidden, "other")).toBe(false);
  });

  it("lists a hidden conversation that has unread messages", () => {
    expect(shownInSidebar({ ...hidden, unreadCount: 2 })).toBe(true);
  });

  it("lists a hidden conversation while it is open", () => {
    expect(shownInSidebar(hidden, "dm")).toBe(true);
  });
});

describe("recent conversations", () => {
  it("moves a revisited conversation to the front without duplicates", () => {
    expect(visitConversation(["channel", "human", "agent"], "agent")).toEqual([
      "agent",
      "channel",
      "human",
    ]);
  });

  it("keeps a bounded on-device history", () => {
    const history = Array.from({ length: 50 }, (_, index) => `conversation-${index}`);
    const visited = visitConversation(history, "new");
    expect(visited).toHaveLength(50);
    expect(visited[0]).toBe("new");
    expect(visited).not.toContain("conversation-49");
  });

  it("mixes channels, human DMs and agent DMs by visit, not activity or kind", () => {
    const conversations = [
      { id: "channel", kind: "channel", joined: true },
      { id: "human", kind: "dm", joined: true },
      { id: "agent", kind: "agent_dm", joined: true },
    ] as const;
    expect(recentConversations(conversations, ["agent", "channel", "human"])).toEqual([
      conversations[2],
      conversations[0],
      conversations[1],
    ]);
  });

  it("returns at most five accessible joined conversations and no discussions", () => {
    const conversations = [
      { id: "discussion", kind: "discussion" as const, joined: true },
      { id: "left", kind: "channel" as const, joined: false },
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `channel-${index}`,
        kind: "channel" as const,
        joined: true,
      })),
    ];
    const history = [
      "removed",
      "discussion",
      "left",
      ...conversations.slice(2).map(({ id }) => id),
    ];
    expect(recentConversations(conversations, history).map(({ id }) => id)).toEqual([
      "channel-0",
      "channel-1",
      "channel-2",
      "channel-3",
      "channel-4",
    ]);
  });

  it("does not fill the list with conversations the user never visited", () => {
    expect(recentConversations([{ id: "unvisited", kind: "agent_dm", joined: true }], [])).toEqual(
      [],
    );
  });
});

test("conversations go to their own section, and the rest to the built-in sections", () => {
  const rows = [
    { id: "a", kind: "channel", partner: false, sidebarSectionId: "s1" },
    { id: "b", kind: "channel", partner: false, sidebarSectionId: null },
    { id: "c", kind: "channel", partner: true, sidebarSectionId: "gone" },
    { id: "d", kind: "dm", partner: false },
  ];
  const groups = sidebarGroups(rows, [{ id: "s1", name: "Clients" }]);
  expect(groups.map((group) => [group.label, group.items.map((row) => row.id)])).toEqual([
    ["Clients", ["a"]],
    ["Channels", ["b"]],
    ["Partner channels", ["c"]],
    ["Direct messages", ["d"]],
  ]);
});
