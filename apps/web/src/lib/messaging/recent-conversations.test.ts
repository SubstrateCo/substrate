import { recentConversations, recentOutOfView, visitConversation } from "./recent-conversations";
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

  it("returns only accessible joined conversations and no discussions", () => {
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
      "channel-5",
    ]);
  });

  it("does not fill the list with conversations the user never visited", () => {
    expect(recentConversations([{ id: "unvisited", kind: "agent_dm", joined: true }], [])).toEqual(
      [],
    );
  });

  describe("out of view", () => {
    const groups = [
      { key: "channel", items: [{ id: "launch" }, { id: "design" }] },
      { key: "dm", items: [{ id: "bob" }, { id: "ana" }] },
      { key: "section-1", items: [{ id: "filed" }] },
    ];
    const recent = [{ id: "bob" }, { id: "launch" }, { id: "filed" }, { id: "design" }];
    const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);

    it("leaves out conversations that an expanded section shows below", () => {
      expect(ids(recentOutOfView(recent, groups, { dm: true }))).toEqual(["bob"]);
    });

    it("keeps conversations of every collapsed section, built-in or custom, by last visit", () => {
      expect(ids(recentOutOfView(recent, groups, { channel: true, "section-1": true }))).toEqual([
        "launch",
        "filed",
        "design",
      ]);
    });

    it("leaves out the selected conversation, which its collapsed section still shows", () => {
      expect(ids(recentOutOfView(recent, groups, { channel: true }, "launch"))).toEqual(["design"]);
    });

    it("is empty when every section is expanded, so the list renders no section", () => {
      expect(recentOutOfView(recent, groups, {})).toEqual([]);
      expect(recentOutOfView(recent, groups, { channel: false })).toEqual([]);
    });

    it("takes the five latest among the hidden ones, not five before filtering", () => {
      const many = Array.from({ length: 7 }, (_, index) => ({ id: `hidden-${index}` }));
      const mixed = [{ id: "launch" }, { id: "design" }, ...many];
      const result = recentOutOfView(mixed, [...groups, { key: "partner", items: many }], {
        partner: true,
      });
      expect(ids(result)).toEqual(ids(many.slice(0, 5)));
    });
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
