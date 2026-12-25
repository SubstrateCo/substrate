import { messagingLimits, type ConversationKind } from "@substrate/contracts/messaging/input";
import { canManage } from "@substrate/contracts/messaging/permissions";

import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import {
  canDelete,
  canRenameChannel,
  canShare,
  leaveBlocked,
  leavePlan,
  partnerTargetAllowed,
  validateBody,
  validateCreate,
  validateEmoji,
  type Viewer,
} from "./policy";
import { describe, expect, test } from "bun:test";

const host = "host";
const conversation = (kind: ConversationKind, createdBy = "owner") => ({
  kind,
  organizationId: host,
  createdBy,
});
const viewer = (overrides: Partial<Viewer> = {}): Viewer => ({
  userId: "owner",
  organizationId: host,
  agent: false,
  admin: false,
  ...overrides,
});
const connected = true;

test("DM deletion belongs to the host owner, not other participants, admins, partners or agents", () => {
  for (const kind of ["dm", "agent_dm"] as const) {
    expect(canDelete(conversation(kind), viewer())).toBe(true);
    expect(canDelete(conversation(kind), viewer({ userId: "other" }))).toBe(false);
    expect(canDelete(conversation(kind), viewer({ userId: "other", admin: true }))).toBe(false);
    expect(canDelete(conversation(kind), viewer({ agent: true }))).toBe(false);
    expect(canDelete(conversation(kind), viewer({ organizationId: "partner" }))).toBe(false);
  }
  expect(canDelete(conversation("discussion"), viewer())).toBe(false);
});

describe("canShare", () => {
  test("the channel owner shares without admin approval; other host members and admins do not", () => {
    expect(canShare(conversation("channel"), viewer(), false)).toBe(true);
    expect(canShare(conversation("channel"), viewer({ userId: "other", admin: true }), false)).toBe(
      false,
    );
    expect(canShare(conversation("channel"), viewer({ userId: "other" }), false)).toBe(false);
  });

  test("only channels are shared, so DMs, groups, agent DMs and discussions never are", () => {
    for (const kind of ["group", "dm", "agent_dm", "discussion"] as const)
      for (const actor of [viewer(), viewer({ organizationId: "partner", admin: true })])
        expect(canShare(conversation(kind), actor, connected)).toBe(false);
  });

  test("a partner admin manages only a channel shared with their organization", () => {
    const partner = viewer({ userId: "partner", organizationId: "partner" });
    expect(canShare(conversation("channel"), { ...partner, admin: true }, connected)).toBe(true);
    expect(canShare(conversation("channel"), { ...partner, admin: true }, false)).toBe(false);
    expect(canShare(conversation("channel"), partner, connected)).toBe(false);
  });

  test("agents never share, even for an admin owner", () => {
    expect(canShare(conversation("channel"), viewer({ agent: true, admin: true }), connected)).toBe(
      false,
    );
  });
});

test("canManage allows only the host resource owner, never uninvited admins, DMs, partners or agents", () => {
  expect(canManage(conversation("group"), viewer())).toBe(true);
  expect(canManage(conversation("channel"), viewer({ userId: "other", admin: true }))).toBe(false);
  expect(canManage(conversation("channel"), viewer({ userId: "other" }))).toBe(false);
  expect(canManage(conversation("dm"), viewer({ admin: true }))).toBe(false);
  expect(canManage(conversation("agent_dm"), viewer({ admin: true }))).toBe(false);
  expect(canManage(conversation("group"), viewer({ agent: true }))).toBe(false);
  expect(canManage(conversation("group"), viewer({ organizationId: "partner", admin: true }))).toBe(
    false,
  );
});

test("channel rename authority follows the owner for people and agents, without management powers", () => {
  for (const agent of [false, true]) {
    expect(canRenameChannel(conversation("channel"), viewer({ agent }))).toBe(true);
    expect(
      canRenameChannel(conversation("channel"), viewer({ agent, userId: "other", admin: true })),
    ).toBe(false);
    expect(
      canRenameChannel(conversation("channel"), viewer({ agent, organizationId: "partner" })),
    ).toBe(false);
    for (const kind of ["group", "dm", "agent_dm", "discussion"] as const)
      expect(canRenameChannel(conversation(kind), viewer({ agent }))).toBe(false);
  }
  expect(canManage(conversation("channel"), viewer({ agent: true }))).toBe(false);
  expect(canShare(conversation("channel"), viewer({ agent: true, admin: true }), connected)).toBe(
    false,
  );
});

test("the host targets any partner, a partner only itself, and nobody the host", () => {
  const partner = viewer({ organizationId: "partner" });
  expect(partnerTargetAllowed(conversation("channel"), viewer(), "partner")).toBe(true);
  expect(partnerTargetAllowed(conversation("channel"), viewer(), host)).toBe(false);
  expect(partnerTargetAllowed(conversation("channel"), partner, "partner")).toBe(true);
  expect(partnerTargetAllowed(conversation("channel"), partner, "another")).toBe(false);
  expect(partnerTargetAllowed(conversation("channel"), partner, host)).toBe(false);
});

test("new conversations need the right recipient count and a channel name", () => {
  expect(() => validateCreate({ kind: "dm" }, 2)).toThrow(ValidationError);
  expect(() => validateCreate({ kind: "group" }, 1)).toThrow(ValidationError);
  expect(() => validateCreate({ kind: "channel", name: "  " }, 0)).toThrow(ValidationError);
  expect(validateCreate({ kind: "channel", name: " Launch " }, 0)).toEqual({
    name: "Launch",
    private: false,
  });
  expect(validateCreate({ kind: "group", private: false }, 2)).toEqual({
    name: null,
    private: true,
  });
});

test("owners leave only by naming another owner; DMs and agents cannot leave", () => {
  expect(leavePlan(conversation("group"), viewer({ userId: "member" }))).toBe("leave");
  expect(leavePlan(conversation("group"), viewer(), "next")).toBe("transfer");
  expect(leavePlan(conversation("group"), viewer(), "owner")).toBe("blocked");
  expect(leavePlan(conversation("group"), viewer({ organizationId: "partner" }))).toBe("leave");
  expect(() => leavePlan(conversation("dm"), viewer({ userId: "member" }))).toThrow(
    AccessDeniedError,
  );
  expect(() => leavePlan(conversation("agent_dm"), viewer(), "next")).toThrow(AccessDeniedError);
  expect(() => leavePlan(conversation("group"), viewer({ agent: true }))).toThrow(
    AccessDeniedError,
  );
  expect(leaveBlocked(true)).toBeInstanceOf(ConflictError);
  expect(leaveBlocked(false).message).toContain("Delete the conversation");
});

test("bodies and reactions must not be blank or too long", () => {
  expect(() => validateBody(" ")).toThrow(ValidationError);
  expect(() => validateBody("x".repeat(messagingLimits.body + 1))).toThrow(ValidationError);
  expect(() => validateBody("x".repeat(messagingLimits.body))).not.toThrow();
  expect(() => validateEmoji("")).toThrow(ValidationError);
  expect(() => validateEmoji("x".repeat(messagingLimits.emoji + 1))).toThrow(ValidationError);
  expect(() => validateEmoji("x".repeat(messagingLimits.emoji))).not.toThrow();
});
