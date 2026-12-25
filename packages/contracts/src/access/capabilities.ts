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

/** Lower bounds for the access proof. Lifecycle actions also check the specific record type. */
export const recordActionLevels = {
  view: "view",
  ...openRecordLevels,
  share: openRecordLevels.manage,
  archive: "edit",
  delete: "edit",
} as const satisfies Record<string, PermissionLevel>;
export type RecordAction = keyof typeof recordActionLevels;
type RecordFacts = RecordAccess & {
  containerArchived?: boolean;
  inherited?: boolean;
  canDeleteInteraction?: boolean;
};

/** The same decision drives repository authorization and visible record actions. */
export function recordDenial(type: EntityType, action: RecordAction, facts: RecordFacts) {
  const { level, archived, containerArchived } = facts;
  if (type === "actor" || type === "channel" || type === "calendar") return "denied";
  if (!Object.hasOwn(recordActionLevels, action) || !atLeast(level, recordActionLevels[action]))
    return "denied";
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
      if (type === "contact_interaction") {
        if (!facts.canDeleteInteraction) return "denied";
        break;
      }
      const minimum = minimumFor(deleteLevels, type);
      if (!minimum || !atLeast(level, minimum)) return "denied";
      if (type === "project" && !archived) return "archiveFirst";
      return type === "task" && containerArchived ? "containerArchived" : null;
    }
    case "share":
      if (!rule.share) return "denied";
      if (archived || containerArchived) return "archived";
      if (type !== "project" && facts.inherited !== false) return "inherited";
      return null;
    case "comment":
    case "edit":
    case "manage":
      if (action === "comment" && !rule.discuss && type !== "project") return "denied";
      break;
    default:
      return "denied";
  }
  return archived || containerArchived ? "archived" : null;
}

export function recordCapabilities(type: ContentType, access: RecordFacts) {
  const can = (action: RecordAction) => recordDenial(type, action, access) === null;
  return {
    canView: can("view"),
    canComment: can("comment"),
    canEdit: can("edit"),
    canManageAccess: can("manage"),
    canShare: can("share"),
    canArchive: can("archive"),
    canDelete: can("delete"),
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
