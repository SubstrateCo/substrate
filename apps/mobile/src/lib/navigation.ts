import type { ContextTargetType } from "@substrate/contracts/context/input";

import { z } from "zod";

/** The mobile screen that opens each record type, or null when mobile has no screen for it. */
const recordScreens = {
  task: "task",
  project: "project",
  contact: "contact",
  contact_interaction: "interaction",
  company: "company",
  deal: "deal",
  table: null,
  table_row: null,
  calendar_event: null,
  interface: null,
  file: null,
  file_folder: null,
} as const satisfies Record<ContextTargetType, string | null>;

type RecordKind = NonNullable<(typeof recordScreens)[ContextTargetType]>;
const recordKinds = Object.values(recordScreens).filter((kind) => kind !== null);

const recordTarget = z.object({
  kind: z.custom<RecordKind>((value) => recordKinds.some((kind) => kind === value)),
  id: z.string().min(1),
  projectId: z.string().optional(),
});
export type RecordTarget = z.infer<typeof recordTarget>;

/**
 * The mobile screen for a record, or null when mobile cannot open its type. `location` is a child
 * record's container, such as a task's project.
 */
export function recordTargetFor(
  entityType: ContextTargetType,
  entityId: string,
  location?: string | null,
): RecordTarget | null {
  const kind = recordScreens[entityType];
  if (!kind) return null;
  if (kind === "task" && location) return { kind, id: entityId, projectId: location };
  return { kind, id: entityId };
}

export function parseRecordTarget(value: string | undefined): RecordTarget | undefined {
  if (!value) return undefined;
  try {
    const result = recordTarget.safeParse(JSON.parse(value));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
