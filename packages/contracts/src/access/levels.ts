/** Entity grant levels, weakest first. The database enum uses this order. */
export const permissionLevels = ["view", "comment", "edit", "owner"] as const;
export type PermissionLevel = (typeof permissionLevels)[number];
export type ReadWriteLevel = "view" | "edit";

/** Whether `level` grants at least `minimum`. No level grants nothing. */
export function atLeast(level: PermissionLevel | null | undefined, minimum: PermissionLevel) {
  return !!level && permissionLevels.indexOf(level) >= permissionLevels.indexOf(minimum);
}

export const permissionLabels: Record<PermissionLevel, string> = {
  view: "Can view",
  comment: "Can comment",
  edit: "Can edit",
  owner: "Owner",
};

export const permissionVerbs: Record<PermissionLevel, string> = {
  view: "view",
  comment: "comment on",
  edit: "edit",
  owner: "edit and manage access to",
};

/**
 * CRM sharing names the owner level by what it allows, because a CRM record also has a
 * responsible owner who need not have access.
 */
export const crmAccessLabels: Record<PermissionLevel, string> = {
  ...permissionLabels,
  owner: "Can manage access",
};
