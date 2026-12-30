import { recordTypes, type EntityType, type RecordTypesWith } from "../records/registry";
import { atLeast, type PermissionLevel } from "./levels";

type RecordAccess = { level: PermissionLevel | null | undefined; archived: boolean };
type ContentType = RecordTypesWith<"context", true>;

/** Minimum grants for actions on an open record. */
export const openRecordLevels = {
  comment: "comment",
  edit: "edit",
  manage: "owner",
} as const satisfies Record<string, PermissionLevel>;

/** Table schemas and views, interface definitions, and project fields. */
export const structureLevels = {
  table: "owner",
  interface: "edit",
  project: "owner",
} as const satisfies Partial<Record<ContentType, PermissionLevel>>;

/** Lifecycle actions can apply to archived records. Channels use conversation membership. */
const archiveLevels = {
  label: "edit",
  interface: "owner",
  table: "owner",
  project: "owner",
  task: "edit",
  contact: "edit",
  company: "edit",
} as const satisfies Record<Exclude<RecordTypesWith<"archive", true>, "channel">, PermissionLevel>;

const deleteLevels = {
  interface: "owner",
  project: "owner",
  task: "edit",
  file: "owner",
  file_folder: "owner",
  table: "owner",
} as const satisfies Record<RecordTypesWith<"delete", true>, PermissionLevel>;

/** Lower bounds for the access proof. Lifecycle actions also check the specific record type. */
export const recordActionLevels = {
  view: "view",
  ...openRecordLevels,
  editStructure: "edit",
  share: openRecordLevels.manage,
  archive: "edit",
  delete: "edit",
} as const satisfies Record<string, PermissionLevel>;
export type RecordAction = keyof typeof recordActionLevels;
type RecordFacts = RecordAccess & {
  containerArchived?: boolean;
  inherited?: boolean;
};

/** The same decision drives repository authorization and visible record actions. */
export function recordDenial(type: EntityType, action: RecordAction, facts: RecordFacts) {
  const { level, archived, containerArchived } = facts;
  if (type === "actor" || type === "channel" || type === "calendar") return "denied";
  if (!atLeast(level, recordActionLevels[action])) return "denied";
  const rule = recordTypes[type];
  switch (action) {
    case "view":
      return null;
    case "archive": {
      const minimum = minimumFor(archiveLevels, type);
      if (!minimum || !atLeast(level, minimum)) return "denied";
      return containerArchived ? "containerArchived" : null;
    }
    case "delete": {
      const minimum = minimumFor(deleteLevels, type);
      if (!minimum || !atLeast(level, minimum)) return "denied";
      if (!archived && (type === "project" || type === "table" || type === "interface"))
        return "archiveFirst";
      return type === "task" && containerArchived ? "containerArchived" : null;
    }
    case "share":
      if (!rule.share) return "denied";
      if (archived || containerArchived) return "archived";
      if (type !== "project" && facts.inherited !== false) return "inherited";
      return null;
    case "editStructure": {
      const minimum = minimumFor(structureLevels, type);
      if (!minimum || !atLeast(level, minimum)) return "denied";
      break;
    }
    case "comment":
    case "edit":
    case "manage":
      if (action === "comment" && !rule.discuss && type !== "project") return "denied";
      break;
  }
  return archived || containerArchived ? "archived" : null;
}

export function recordCapabilities(type: ContentType, access: RecordFacts) {
  const can = (action: RecordAction) => recordDenial(type, action, access) === null;
  return {
    canView: can("view"),
    canComment: can("comment"),
    canEdit: can("edit"),
    canEditStructure: can("editStructure"),
    canManageAccess: can("manage"),
    canShare: can("share"),
    canArchive: can("archive"),
    canDelete: can("delete"),
  };
}

function minimumFor(levels: Partial<Record<EntityType, PermissionLevel>>, type: EntityType) {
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
