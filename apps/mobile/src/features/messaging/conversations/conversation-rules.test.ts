import type { Conversation, ConversationMember } from "../types";
import { conversationAgentOptions, sidebarSections } from "./conversation-rules";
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
  test("the sidebar lists joined conversations by section and skips record discussions", () => {
    const sections = sidebarSections(
      [
        conversation({ id: "a" }),
        conversation({ id: "b", partner: true }),
        conversation({ id: "c", kind: "dm" }),
        conversation({ id: "d", joined: false }),
        conversation({
          id: "e",
          kind: "discussion",
          subject: { entityType: "task", entityId: "t", location: "p", title: "Task" },
        }),
      ],
      [{ conversationId: "c", unreadCount: 2, mentionCount: 1 }],
    );
    expect(sections.channels.map((row) => row.id)).toEqual(["a"]);
    expect(sections.partner.map((row) => row.id)).toEqual(["b"]);
    expect(sections.direct.map((row) => [row.id, row.unreadCount])).toEqual([["c", 2]]);
  });

  test("the sidebar keeps the person's built-in order and ignores keys from custom sections", () => {
    const row = (
      id: string,
      sidebarSortKey: string | null,
      sidebarSectionId: string | null = null,
    ) => conversation({ id, sidebarSortKey, sidebarSectionId });
    const { channels } = sidebarSections([
      row("unordered", null),
      row("second", "a1"),
      row("filed", "a0", "custom-section"),
      row("first", "a0"),
    ]);
    expect(channels.map((channel) => channel.id)).toEqual([
      "first",
      "second",
      "unordered",
      "filed",
    ]);
  });

  test("an external assistant in the conversation keeps its provider; own agents have none", () => {
    // SAFETY: tests set only the fields these rules read.
    const member = (fields: Partial<ConversationMember>) => fields as ConversationMember;
    const options = conversationAgentOptions(
      [{ id: "scout", name: "Scout", enabled: true }],
      [
        member({ type: "agent", agentId: "scout", actorId: "a1", name: "Scout", provider: null }),
        member({ type: "agent", agentId: "nova", actorId: "a2", name: "Nova", provider: "muse" }),
      ],
    );
    expect(options.map(({ agentId, provider }) => [agentId, provider])).toEqual([
      ["scout", null],
      ["nova", "muse"],
    ]);
  });
});
