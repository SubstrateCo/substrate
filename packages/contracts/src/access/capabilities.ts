import type { PermissionLevel } from "./levels";
import { atLeast } from "./levels";

type RecordAccess = { level: PermissionLevel | null | undefined; archived: boolean };

/** Sharing controls use server-resolved active ownership, not the number of grants. */
export type AccessGrant = {
  actorEntityId: string;
  level: PermissionLevel;
  isLastActiveOwner: boolean;
};

/** What the reader may do in a record. An archived record is read-only until it is restored. */
export function entityCapabilities({ level, archived }: RecordAccess) {
  return {
    canEdit: !archived && atLeast(level, "edit"),
    canManageAccess: !archived && atLeast(level, "owner"),
  };
}

/** Only project owners archive, restore, or delete a project. */
export function projectCapabilities(access: RecordAccess) {
  return {
    ...entityCapabilities(access),
    canArchive: atLeast(access.level, "owner"),
    canAddDiscussionAgent: !access.archived && atLeast(access.level, "comment"),
  };
}

/** Editors may restore or delete an archived task, but an archived project blocks all changes. */
export function taskCapabilities({
  level,
  archived,
  projectArchived,
}: RecordAccess & { projectArchived: boolean }) {
  const canChange = !projectArchived && atLeast(level, "edit");
  return {
    canEdit: canChange && !archived,
    canArchive: canChange,
    canDelete: canChange,
  };
}

/** Editors can archive and restore contacts and companies. */
export function contactRecordCapabilities(access: RecordAccess) {
  const capabilities = entityCapabilities(access);
  return {
    ...capabilities,
    canArchive: atLeast(access.level, "edit"),
  };
}

export type ContactRecordCapabilities = ReturnType<typeof contactRecordCapabilities>;

/** Tables and interfaces have no archive lifecycle. Only owners share or delete them. */
export function containerCapabilities({ level }: Pick<RecordAccess, "level">) {
  const capabilities = entityCapabilities({ level, archived: false });
  return { ...capabilities, canDelete: capabilities.canManageAccess };
}

/** File and folder owners may move or delete inherited items, but share only at the root. */
export function fileRecordCapabilities({
  level,
  entityId,
  accessEntityId,
}: Pick<RecordAccess, "level"> & { entityId: string; accessEntityId: string }) {
  const capabilities = containerCapabilities({ level });
  return {
    ...capabilities,
    canManageAccess: capabilities.canManageAccess && entityId === accessEntityId,
    canMove: capabilities.canDelete,
  };
}
