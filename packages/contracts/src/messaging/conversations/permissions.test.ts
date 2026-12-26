import {
  canJoin,
  canLeave,
  canManageOwnAgents,
  canManage,
  canRemoveMember,
  isOwner,
  ownerCandidates,
  owns,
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
const viewer = { userId: "owner", organizationId: "workspace", agent: false };

test("only the human host owner manages channel and group membership", () => {
  for (const kind of ["channel", "group"] as const) {
    const facts = { ...conversation, kind };
    expect(canManage(facts, viewer)).toBe(true);
    expect(canManage(facts, { ...viewer, userId: "member" })).toBe(false);
    expect(canManage(facts, { ...viewer, organizationId: "partner" })).toBe(false);
    expect(canManage(facts, { ...viewer, agent: true })).toBe(false);
  }
  for (const kind of ["dm", "agent_dm", "discussion"] as const)
    expect(canManage({ ...conversation, kind }, viewer)).toBe(false);
});

test("host ownership is distinct from membership management for direct conversations", () => {
  for (const kind of ["dm", "agent_dm"] as const) {
    const facts = { ...conversation, kind };
    expect(owns(facts, viewer)).toBe(true);
    expect(owns(facts, { ...viewer, userId: "member" })).toBe(false);
    expect(owns(facts, { ...viewer, organizationId: "partner" })).toBe(false);
    expect(owns(facts, { ...viewer, agent: true })).toBe(false);
  }
});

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
  expect(canRemoveMember(manager, "viewer", { ...human, userId: null })).toBe(false);
  expect(canRemoveMember(manager, "viewer", { ...human, userId: undefined })).toBe(false);
});
