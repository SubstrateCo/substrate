import type { ContextTargetType } from "@substrate/contracts/context/input";

/** The mobile record screen that opens each record type, or the app that shows it. */
const recordKinds = {
  task: "task",
  project: "project",
  contact: "contact",
  contact_interaction: "interaction",
  company: "company",
  deal: "deal",
  table: "table",
  table_row: "table_row",
  calendar_event: "calendar_event",
  interface: "interface",
  file: "file",
  file_folder: "file_folder",
} as const satisfies Record<ContextTargetType, string>;

export const screenRecordKinds = [
  "task",
  "project",
  "contact",
  "company",
  "deal",
  "interaction",
] as const;
/** A record that mobile opens on its own pushed screen. */
export type ScreenRecordKind = (typeof screenRecordKinds)[number];
/** A record whose app opens it; the app reads its id from the route. */
export type AppRecordKind = Exclude<(typeof recordKinds)[ContextTargetType], ScreenRecordKind>;
export type RecordKind = ScreenRecordKind | AppRecordKind;

/**
 * A record to open. `projectId` is a task's project. `location` is the container of another child
 * record, such as a table row's table.
 */
export type RecordTarget =
  | { kind: ScreenRecordKind; id: string; projectId?: string }
  | { kind: AppRecordKind; id: string; location?: string };
export type ScreenRecordTarget = Extract<RecordTarget, { kind: ScreenRecordKind }>;

export function isScreenRecordKind(value: string | undefined): value is ScreenRecordKind {
  return screenRecordKinds.some((kind) => kind === value);
}

export function isScreenRecord(target: RecordTarget): target is ScreenRecordTarget {
  return isScreenRecordKind(target.kind);
}

/** The target that opens a record of any type. `location` is a child record's container. */
export function recordTargetFor(
  entityType: ContextTargetType,
  entityId: string,
  location?: string | null,
): RecordTarget {
  const kind = recordKinds[entityType];
  if (kind === "task" && location) return { kind, id: entityId, projectId: location };
  if (isScreenRecordKind(kind)) return { kind, id: entityId };
  return location ? { kind, id: entityId, location } : { kind, id: entityId };
}

export function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
