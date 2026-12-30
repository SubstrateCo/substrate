import type { ActivityAction } from "../activity/activity.ts";
import type { OptionalAppId } from "../apps/index.ts";
import { calendarRecordTypes } from "../calendar/records.ts";
import { contactRecordTypes } from "../contacts/records.ts";
import { fileRecordTypes } from "../files/records.ts";
import { interfaceRecordTypes } from "../interfaces/records.ts";
import { messagingRecordTypes } from "../messaging/records.ts";
import { tableRecordTypes } from "../tables/records.ts";
import { taskRecordTypes } from "../tasks/records.ts";

/** Entity types. The database `entity_type` enum uses this list. */
export const entityTypes = [
  "actor",
  "contact",
  "project",
  "task",
  "company",
  "calendar",
  "calendar_event",
  "file",
  "file_folder",
  "channel",
  "table",
  "table_row",
  "interface",
  "label",
] as const;
export type EntityType = (typeof entityTypes)[number];

/**
 * Who reaches the records in a container without a grant.
 * - `grants`: only actors with a grant on the container.
 * - `members`: workspace-wide records; members edit and admins manage. Grants are ignored.
 */
type ContainerSharing = "grants" | "members";

/**
 * What every part of the app knows about one entity type.
 *
 * A root entity is its own access container and sets its sharing. A child uses its parent's
 * container, so the parent's sharing applies to it.
 */
export type RecordType = {
  /** The English noun for one record, such as "Task". */
  label: string;
  /** The English noun for several records, such as "Tasks". */
  plural: string;
  /** Optional apps that the organization must enable to read or create the record. */
  apps: readonly OptionalAppId[];
  /** People link this record type in context views, reference it from messages, and open it. */
  context: boolean;
  /** Context search finds records of this type. */
  search: boolean;
  /** Admins archive, restore or delete these roots in the organization's resource settings. */
  managed: boolean;
  /** People archive and restore these records. An archived record takes no edits or new links. */
  archive: boolean;
  /**
   * The record has its own discussion thread. Its readers read it and its commenters post in it.
   * Work records have one; containers, such as projects, do not: their records do.
   */
  discuss: boolean;
  /** People with edit access attach files to the record. Like `discuss`, work records only. */
  attach: boolean;
  /** Owners give a person a direct grant on the record, or take it away. */
  share: boolean;
  /** People and agents delete the record for good. An agent's deletion waits for its owner. */
  delete: boolean;
  /** Containers people organize into personal sidebar groups. */
  sidebar?: true;
  /** Native records that support organization-defined extension fields. */
  extensions?: true;
  /** Records that support organization-defined variants and lifecycles. */
  variants?: true;
  /**
   * One actor is responsible for the record. `label` names the role, such as "Owner". `changed`
   * is the activity action the type records when the responsible actor changes.
   */
  responsible?: { label: string; changed: ActivityAction };
} & ({ sharing: ContainerSharing; parent?: EntityType } | { parent: EntityType; sharing?: never });

/** Each domain registers the record types it owns. */
export type RecordTypes<Type extends EntityType = EntityType> = {
  readonly [Key in Type]: RecordType;
};

const coreRecordTypes = {
  label: {
    label: "Label",
    plural: "Labels",
    apps: [],
    sharing: "members",
    context: false,
    search: false,
    managed: false,
    archive: true,
    discuss: false,
    attach: false,
    share: false,
    delete: false,
  },
  actor: {
    label: "Actor",
    plural: "Actors",
    apps: [],
    sharing: "grants",
    context: false,
    search: false,
    managed: false,
    archive: false,
    discuss: false,
    attach: false,
    share: false,
    delete: false,
  },
} as const satisfies RecordTypes<"actor" | "label">;

/** What an actor is: a person or an agent. */
export const actorTypes = ["human", "agent"] as const;
export type ActorType = (typeof actorTypes)[number];

/**
 * Every entity type's record type. A new entity type does not compile until a domain registers it.
 * The key order is the order of every list derived from the registry, such as enum options and
 * tabs, so it is written out here instead of spread from the domains.
 */
export const recordTypes = {
  task: taskRecordTypes.task,
  project: taskRecordTypes.project,
  contact: contactRecordTypes.contact,
  company: contactRecordTypes.company,
  calendar_event: calendarRecordTypes.calendar_event,
  calendar: calendarRecordTypes.calendar,
  file: fileRecordTypes.file,
  file_folder: fileRecordTypes.file_folder,
  actor: coreRecordTypes.actor,
  label: coreRecordTypes.label,
  channel: messagingRecordTypes.channel,
  table: tableRecordTypes.table,
  table_row: tableRecordTypes.table_row,
  interface: interfaceRecordTypes.interface,
} as const satisfies RecordTypes;

type Registry = typeof recordTypes;
type RecordFlag =
  | "context"
  | "search"
  | "managed"
  | "archive"
  | "discuss"
  | "attach"
  | "share"
  | "delete"
  | "sidebar"
  | "extensions"
  | "variants";

/** The record types whose `Flag` is one of `Value`. */
export type RecordTypesWith<Flag extends RecordFlag, Value extends RecordType[Flag]> = {
  [Type in EntityType]: Registry[Type] extends Record<Flag, Value> ? Type : never;
}[EntityType];

// SAFETY: `satisfies RecordTypes` above requires exactly one key for each entity type.
const registryOrder = Object.keys(recordTypes) as EntityType[];

/** The record types whose `flag` is one of `values`, in registry order. */
export function recordTypesWith<Flag extends RecordFlag, const Value extends RecordType[Flag]>(
  flag: Flag,
  ...values: Value[]
): readonly RecordTypesWith<Flag, Value>[] {
  const wanted: readonly RecordType[Flag][] = values;
  // SAFETY: the filter keeps exactly the types whose flag is one of `values`, which
  // RecordTypesWith names.
  return registryOrder.filter((type) => {
    const rule: RecordType = recordTypes[type];
    return wanted.includes(rule[flag]);
  }) as RecordTypesWith<Flag, Value>[];
}

/** Record types that have their own discussion thread. */
export const discussionTypes = recordTypesWith("discuss", true);

export const archivableTypes = recordTypesWith("archive", true);
export const deletableTypes = recordTypesWith("delete", true);
export const shareableTypes = recordTypesWith("share", true);

/** Containers whose agents join each discussion of the records inside them. */
export const discussionAgentContainerTypes = ["project"] as const satisfies readonly EntityType[];

/** Record types that take file attachments. */
export const attachmentTypes = recordTypesWith("attach", true);
export type AttachmentType = (typeof attachmentTypes)[number];

export const sidebarRecordTypes = recordTypesWith("sidebar", true);
export type SidebarRecordType = (typeof sidebarRecordTypes)[number];

export const variantObjectKeys = recordTypesWith("variants", true);
export type VariantObjectKey = (typeof variantObjectKeys)[number];

/** The sharing of the entity's container: its own for a root, its parent's for a child. */
export function containerSharing(type: EntityType): ContainerSharing {
  const rule: RecordType = recordTypes[type];
  return rule.sharing ?? containerSharing(rule.parent!);
}

/** Root types whose containers use one of the given sharing rules. */
export function rootTypesWithSharing(...sharing: ContainerSharing[]): EntityType[] {
  return entityTypes.filter((type) => {
    const rule: RecordType = recordTypes[type];
    return rule.sharing !== undefined && sharing.includes(rule.sharing);
  });
}
