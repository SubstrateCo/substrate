import { recordTypes, type EntityType, type RecordTypesWith } from "../records/registry";
import { atLeast, type PermissionLevel } from "./levels";

type RecordAccess = { level: PermissionLevel | null | undefined; archived: boolean };
type ContentType = Exclude<EntityType, "actor" | "channel" | "calendar">;

/** Minimum grants for actions on an open record. */
export const openRecordLevels = {
  comment: "comment",
  edit: "edit",
  manage: "owner",
} as const satisfies Record<string, PermissionLevel>;

/** Lifecycle actions can apply to archived records. Channels use conversation membership. */
export const archiveLevels = {
  project: "owner",
  task: "edit",
  contact: "edit",
  company: "edit",
} as const satisfies Record<Exclude<RecordTypesWith<"archive", true>, "channel">, PermissionLevel>;

export const deleteLevels = {
  project: "owner",
  task: "edit",
  file: "owner",
  file_folder: "owner",
} as const satisfies Record<
  Exclude<RecordTypesWith<"delete", true>, "contact_interaction">,
  PermissionLevel
>;

/** What the reader may do in a record. An archived record is read-only until it is restored. */
export function entityCapabilities({ level, archived }: RecordAccess) {
  return {
    canEdit: !archived && atLeast(level, openRecordLevels.edit),
    canManageAccess: !archived && atLeast(level, openRecordLevels.manage),
  };
}

/** Resolve actions after membership, app access and the container grant have been checked. */
export function recordCapabilities(
  type: ContentType,
  access: RecordAccess & {
    containerArchived?: boolean;
    inherited?: boolean;
    canDeleteInteraction?: boolean;
  },
) {
  const { level, archived, containerArchived = false } = access;
  const open = !archived && !containerArchived;
  const { canEdit, canManageAccess } = entityCapabilities({ level, archived: !open });
  const rule = recordTypes[type];
  const archiveLevel = minimumFor(archiveLevels, type);
  const deleteLevel = minimumFor(deleteLevels, type);
  const canDelete =
    type === "contact_interaction"
      ? canEdit && !!access.canDeleteInteraction
      : !!deleteLevel &&
        atLeast(level, deleteLevel) &&
        (type !== "project" || archived) &&
        (type !== "task" || !containerArchived);
  return {
    canView: atLeast(level, "view"),
    canComment:
      open && (rule.discuss || type === "project") && atLeast(level, openRecordLevels.comment),
    canEdit,
    canManageAccess,
    canShare: rule.share && (type === "project" || access.inherited === false) && canManageAccess,
    canArchive: !!archiveLevel && !containerArchived && atLeast(level, archiveLevel),
    canDelete,
  };
}

function minimumFor(levels: Partial<Record<ContentType, PermissionLevel>>, type: ContentType) {
  return levels[type];
}

/** Only project owners archive, restore, or delete a project. */
export function projectCapabilities(access: RecordAccess) {
  const { canEdit, canManageAccess, canArchive } = recordCapabilities("project", access);
  return { canEdit, canManageAccess, canArchive };
}

/** Editors may restore or delete an archived task, but an archived project blocks all changes. */
export function taskCapabilities({
  level,
  archived,
  projectArchived,
}: RecordAccess & { projectArchived: boolean }) {
  const { canEdit, canArchive, canDelete } = recordCapabilities("task", {
    level,
    archived,
    containerArchived: projectArchived,
  });
  return { canEdit, canArchive, canDelete };
}

/** Editors can archive and restore contacts and companies. */
export function contactRecordCapabilities(access: RecordAccess) {
  const { canEdit, canManageAccess, canArchive } = recordCapabilities("contact", access);
  return { canEdit, canManageAccess, canArchive };
}

export type ContactRecordCapabilities = ReturnType<typeof contactRecordCapabilities>;
