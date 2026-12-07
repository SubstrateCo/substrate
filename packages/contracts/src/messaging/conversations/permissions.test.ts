import {
  canJoin,
  canLeave,
  canManageOwnAgents,
  canRemoveMember,
  isOwner,
  ownerCandidates,
  threadDestinations,
} from "./permissions";
import { expect, test } from "bun:test";

const conversation = {
  kind: "channel" as const,
  joined: true,
  canManage: false,
  organizationId: "workspace",
  createdBy: "owner",
};
const ownAgent = {
  agentId: "owned-agent",
  userId: null,
  type: "agent" as const,
  organizationId: "workspace",
};
const human = { ...ownAgent, type: "human" as const, userId: "member", agentId: null };
const discussion = { kind: "discussion" as const };

test("only unjoined public channels offer self-join, never members or inherited discussions", () => {
  expect(canJoin({ ...conversation, joined: false, private: false })).toBe(true);
  expect(canJoin({ ...conversation, private: false })).toBe(false);
  expect(canJoin({ ...conversation, joined: false, private: true })).toBe(false);
  expect(canJoin({ ...conversation, joined: false, private: false, ...discussion })).toBe(false);
  expect(canJoin({ ...conversation, joined: false, kind: "group", private: false })).toBe(false);
  expect(canJoin({ ...conversation, joined: false, kind: "dm", private: false })).toBe(false);
});

test("members cannot leave a DM or a record discussion", () => {
  expect(canLeave(conversation)).toBe(true);
  expect(canLeave({ ...conversation, kind: "dm" })).toBe(false);
  expect(canLeave({ ...conversation, kind: "agent_dm" })).toBe(false);
  expect(canManageOwnAgents({ ...conversation, kind: "agent_dm" })).toBe(false);
  expect(canLeave({ ...conversation, ...discussion })).toBe(false);
  expect(canLeave({ ...conversation, joined: false })).toBe(false);
});

test("a member removes their own agent without conversation management rights", () => {
  expect(canRemoveMember(conversation, "member", ownAgent)).toBe(true);
  expect(canRemoveMember({ ...conversation, joined: false }, "member", ownAgent)).toBe(false);
  expect(
    canRemoveMember({ ...conversation, ...discussion, canPost: true }, "member", ownAgent),
  ).toBe(true);
});

test("record commenters manage their own agents without joining or managing human access", () => {
  const record = { ...conversation, ...discussion, joined: false, canPost: true };
  expect(canManageOwnAgents(record)).toBe(true);
  expect(canLeave(record)).toBe(false);
  expect(canManageOwnAgents({ ...record, canPost: false })).toBe(false);
  expect(canRemoveMember(record, "member", { ...ownAgent, agentId: null })).toBe(false);
});

test("even managers cannot remove another person's agent or an agent from a DM", () => {
  const manager = { ...conversation, canManage: true };
  expect(canRemoveMember(manager, "owner", { ...ownAgent, agentId: null })).toBe(false);
  expect(canRemoveMember({ ...conversation, kind: "dm" }, "member", ownAgent)).toBe(false);
  expect(canRemoveMember({ ...conversation, kind: "agent_dm" }, "member", ownAgent)).toBe(false);
});

test("the viewer owns only a conversation they created and still manage", () => {
  expect(isOwner({ ...conversation, canManage: true }, "owner")).toBe(true);
  expect(isOwner(conversation, "owner")).toBe(false);
  expect(isOwner({ ...conversation, canManage: true }, "member")).toBe(false);
});

test("only other people of the host organization may become owner", () => {
  const members = [
    { ...human, userId: "owner" },
    human,
    { ...human, userId: "partner-member", organizationId: "partner" },
    ownAgent,
  ];
  expect(ownerCandidates({ ...conversation, members }).map((member) => member.userId)).toEqual([
    "member",
  ]);
});

test("removing a person requires management and excludes the owner, the viewer, and partners", () => {
  const manager = { ...conversation, canManage: true };
  expect(canRemoveMember(conversation, "viewer", human)).toBe(false);
  expect(canRemoveMember(manager, "viewer", human)).toBe(true);
  expect(canRemoveMember(manager, "member", human)).toBe(false);
  expect(canRemoveMember(manager, "viewer", { ...human, userId: "owner" })).toBe(false);
  expect(canRemoveMember(manager, "viewer", { ...human, organizationId: "partner" })).toBe(false);
});

test("a thread moves only to another unshared channel the person can post in", () => {
  const channel = { kind: "channel" as const, partner: false, canPost: true };
  const destinations = threadDestinations(
    [
      { ...channel, id: "here" },
      { ...channel, id: "other" },
      { ...channel, id: "shared", partner: true },
      { ...channel, id: "readonly", canPost: false },
      { ...channel, id: "dm", kind: "dm" as const },
    ],
    "here",
  );
  expect(destinations.map((conversation) => conversation.id)).toEqual(["other"]);
});
