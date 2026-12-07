import { roles, type OrganizationRole } from "../auth/permissions.ts";
import {
  invitableRoles,
  primaryRole as storedPrimaryRole,
  roleLabel as storedRoleLabel,
} from "../auth/roles.ts";

const roleDescriptions = {
  member: "Works in the channels and projects they are added to.",
  admin: "Manages settings and conversations, invites people, and can remove members.",
  owner: "Full control, including invitations, roles, and other owners.",
} satisfies Record<OrganizationRole, string>;

export const organizationRoles: readonly {
  value: OrganizationRole;
  label: string;
  description: string;
}[] = (["member", "admin", "owner"] as const).map((value) => ({
  value,
  label: storedRoleLabel(value),
  description: roleDescriptions[value],
}));

export function primaryRole(role: string): OrganizationRole {
  return storedPrimaryRole(role);
}

export function roleLabel(role: string) {
  return storedRoleLabel(role);
}

export function invitationRoles(viewerRole: string) {
  const invitable = invitableRoles(viewerRole);
  return organizationRoles.filter((option) => invitable.includes(option.value));
}

export function memberActions({
  viewerRole,
  viewerUserId,
  memberRole,
  memberUserId,
}: {
  viewerRole: string;
  viewerUserId: string;
  memberRole: string;
  memberUserId: string;
}) {
  const viewer = primaryRole(viewerRole);
  const self = viewerUserId === memberUserId;
  const target = primaryRole(memberRole);
  const can = (action: "update" | "delete") =>
    roles[viewer].authorize({ member: [action] }).success;
  return {
    canChangeRole: !self && can("update"),
    canRemove: !self && can("delete") && !(viewer === "admin" && target === "owner"),
  };
}

/** A member as the workspace member list shows it, with what the viewer may do to them. */
export type MemberRow = {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  role: string;
  joinedAt: Date | string;
  self: boolean;
  canChangeRole: boolean;
  canRemove: boolean;
};

/** A role change or removal that waits for the viewer to confirm it. */
export type PendingMemberChange =
  | { kind: "role"; member: MemberRow; role: OrganizationRole }
  | { kind: "remove"; member: MemberRow };

/** What a member can do with each role, said after "they can". */
export const roleCapabilities: Record<OrganizationRole, string> = {
  member: "work in the channels and projects they are added to.",
  admin: "manage settings and resource cleanup, invite people, and remove members.",
  owner: "manage invitations, roles, and other owners.",
};

const roleOrder = { owner: 0, admin: 1, member: 2 } as const;

/** The member list rows: owners first, then admins, then members, each by name. */
export function memberRows(
  members: readonly {
    id: string;
    userId: string;
    role: string;
    createdAt: Date | string;
    user: { name: string; email: string; image?: string | null };
  }[],
  viewer: { userId: string; role: string },
): MemberRow[] {
  return members
    .map((member) => ({
      id: member.id,
      name: member.user.name,
      email: member.user.email,
      image: member.user.image,
      role: member.role,
      joinedAt: member.createdAt,
      self: member.userId === viewer.userId,
      ...memberActions({
        viewerRole: viewer.role,
        viewerUserId: viewer.userId,
        memberRole: member.role,
        memberUserId: member.userId,
      }),
    }))
    .sort(
      (a, b) =>
        roleOrder[primaryRole(a.role)] - roleOrder[primaryRole(b.role)] ||
        a.name.localeCompare(b.name),
    );
}
