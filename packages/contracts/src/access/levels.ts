import type { EntityType } from "../records/registry.ts";

/** Entity grant levels, weakest first. The database enum uses this order. */
export const permissionLevels = ["view", "comment", "edit", "owner"] as const;
export type PermissionLevel = (typeof permissionLevels)[number];
export type ReadWriteLevel = "view" | "edit";

const withoutComment = permissionLevels.filter((level) => level !== "comment");

export function shareLevels(type: EntityType): readonly PermissionLevel[] {
  if (type === "project" || type === "table") return permissionLevels;
  if (type === "file" || type === "file_folder" || type === "interface") return withoutComment;
  return [];
}

/** Whether `level` grants at least `minimum`. No level grants nothing. */
export function atLeast(level: PermissionLevel | null | undefined, minimum: PermissionLevel) {
  return !!level && permissionLevels.indexOf(level) >= permissionLevels.indexOf(minimum);
}

export const permissionLabels: Record<PermissionLevel, string> = {
  view: "Viewer",
  comment: "Commenter",
  edit: "Editor",
  owner: "Owner",
};

export const permissionVerbs: Record<PermissionLevel, string> = {
  view: "view",
  comment: "comment on",
  edit: "edit",
  owner: "edit and manage access to",
};
