import { recentConversations, visitConversation } from "./recent-conversations";
import { preferences } from "@/lib/device-preferences";
import { describe, expect, it } from "bun:test";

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

  it("returns the five latest accessible joined conversations and no discussions", () => {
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

  it("keeps recent visits unchanged when their sections expand or collapse", () => {
    const conversations = [
      { id: "filed", kind: "channel", joined: true, sidebarSectionId: "custom" },
      { id: "human", kind: "dm", joined: true, sidebarSectionId: null },
    ] as const;
    const history = ["human", "filed"];
    const ids = (): string[] => recentConversations(conversations, history).map(({ id }) => id);
    const previous = preferences.conversationSections.read();
    try {
      preferences.conversationSections.write({ custom: false, dm: false });
      expect(ids()).toEqual(history);
      preferences.conversationSections.write({ custom: true, dm: true });
      expect(ids()).toEqual(history);
    } finally {
      preferences.conversationSections.write(previous);
    }
  });

  it("separates visited IDs by account and workspace", () => {
    const scope = { userId: "user-a", organizationId: "workspace-a" };
    const key = preferences.recentConversations(scope).key;
    expect(key).not.toBe(preferences.recentConversations({ ...scope, userId: "user-b" }).key);
    expect(key).not.toBe(
      preferences.recentConversations({ ...scope, organizationId: "workspace-b" }).key,
    );
  });
});
