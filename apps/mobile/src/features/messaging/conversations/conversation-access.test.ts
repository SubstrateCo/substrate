import type { Conversation, ConversationMember } from "../types";
import { leaveOwnerCandidates, ownerCandidates } from "./conversation-access";
import { describe, expect, test } from "bun:test";

const member = (userId: string, organizationId = "org"): ConversationMember => ({
  actorId: `actor-${userId}`,
  type: "human",
  userId,
  agentId: null,
  ownerUserId: null,
  name: userId,
  image: null,
  avatar: null,
  provider: null,
  organizationId,
  external: organizationId !== "org",
});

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
    task: null,
    canManage: true,
    members: [],
    ...overrides,
  } as Conversation;
}

describe("conversation access", () => {
  test("an owner who leaves picks a new owner from the other people", () => {
    const channel = conversation({ createdBy: "me", members: [member("me"), member("alex")] });
    expect(leaveOwnerCandidates(channel, "me")).toEqual([{ userId: "alex", name: "alex" }]);
    expect(leaveOwnerCandidates(channel, "alex")).toEqual([]);
  });

  test("partner members cannot receive ownership of the host's channel", () => {
    const channel = conversation({
      createdBy: "me",
      members: [member("me"), member("alex"), member("pat", "partner")],
    });
    expect(leaveOwnerCandidates(channel, "me")).toEqual([{ userId: "alex", name: "alex" }]);
    expect(ownerCandidates(channel)).toEqual([{ userId: "alex", name: "alex" }]);
  });
});
