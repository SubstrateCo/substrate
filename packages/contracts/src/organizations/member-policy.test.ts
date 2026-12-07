import { memberActions, memberRows, primaryRole, roleLabel } from "./member-policy.ts";
import { describe, expect, test } from "bun:test";

const actions = (viewerRole: string, memberRole: string, self = false) =>
  memberActions({
    viewerRole,
    viewerUserId: "viewer",
    memberRole,
    memberUserId: self ? "viewer" : "other",
  });

describe("memberActions", () => {
  test("owners change roles and remove anyone else", () => {
    expect(actions("owner", "owner")).toEqual({ canChangeRole: true, canRemove: true });
    expect(actions("owner", "member")).toEqual({ canChangeRole: true, canRemove: true });
  });

  test("admins remove members and admins but not owners, and never change roles", () => {
    expect(actions("admin", "member")).toEqual({ canChangeRole: false, canRemove: true });
    expect(actions("admin", "admin")).toEqual({ canChangeRole: false, canRemove: true });
    expect(actions("admin", "owner")).toEqual({ canChangeRole: false, canRemove: false });
  });

  test("members manage nobody", () => {
    expect(actions("member", "member")).toEqual({ canChangeRole: false, canRemove: false });
  });

  test("nobody changes or removes themselves here", () => {
    expect(actions("owner", "owner", true)).toEqual({ canChangeRole: false, canRemove: false });
  });

  test("a multi-role viewer acts with their strongest role", () => {
    expect(actions("member,owner", "owner").canChangeRole).toBe(true);
    expect(actions("admin,member", "member,owner").canRemove).toBe(false);
  });
});

describe("memberRows", () => {
  const member = (userId: string, name: string, role: string) => ({
    id: `m-${userId}`,
    userId,
    role,
    createdAt: "2026-11-01T00:00:00.000Z",
    user: { name, email: `${userId}@example.com` },
  });

  test("lists owners, then admins, then members, each by name", () => {
    const rows = memberRows(
      [
        member("u1", "Zed", "member"),
        member("u2", "Bea", "owner"),
        member("u3", "Amy", "member"),
        member("u4", "Cal", "admin"),
      ],
      { userId: "u2", role: "owner" },
    );
    expect(rows.map((row) => row.name)).toEqual(["Bea", "Cal", "Amy", "Zed"]);
  });

  test("marks the viewer's own row, which they cannot change or remove", () => {
    const [self] = memberRows([member("u1", "Ann", "owner")], { userId: "u1", role: "owner" });
    expect(self).toMatchObject({ self: true, canChangeRole: false, canRemove: false });
  });
});

describe("roles", () => {
  test("picks the strongest stored role and labels it", () => {
    expect(primaryRole("member, admin")).toBe("admin");
    expect(roleLabel("owner")).toBe("Owner");
    expect(roleLabel("unknown")).toBe("Member");
  });
});
