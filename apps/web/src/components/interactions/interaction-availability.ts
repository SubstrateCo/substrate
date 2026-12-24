import type {
  InteractionDirectory,
  InteractionTimeline,
  interactionDayRanges,
} from "@substrate/contracts/context/interactions";

export function interactionFields(has: (id: string, operation: "read" | "write") => boolean) {
  const kind = has("kind", "read");
  const when = has("occurredAt", "read");
  const summary = has("summary", "read");
  const editSummary = summary && has("summary", "write");
  return {
    kind,
    when,
    summary,
    editSummary,
    origin: has("origin", "read"),
    actor: has("createdByActorEntityId", "read"),
    duration: when && has("endedAt", "read"),
    // Native manual commands own type and time. Generic catalog writes do not.
    create: kind && when && editSummary,
  };
}

export type InteractionFields = ReturnType<typeof interactionFields>;

export function hasInteractionEdits(
  fields: InteractionFields,
  record: {
    origin?: string;
    kind?: string;
    occurredAt?: string | Date;
    participants?: readonly unknown[];
  },
) {
  return (
    fields.editSummary ||
    (record.origin === "manual" &&
      !!record.kind &&
      !!record.occurredAt &&
      (fields.kind || fields.when || !!record.participants))
  );
}

export function interactionPreferences<
  T extends Pick<InteractionTimeline, "kind" | "origin"> & {
    directorySort?: InteractionDirectory["sort"];
    days: (typeof interactionDayRanges)[number];
  },
>(saved: T, fields: InteractionFields) {
  const { kind, origin, days, directorySort, ...rest } = saved;
  return {
    ...rest,
    kind: fields.kind ? kind : undefined,
    origin: fields.origin ? origin : undefined,
    days: fields.when ? days : ("all" as const),
    directorySort:
      !fields.when && (!directorySort || directorySort === "latest")
        ? ("name" as const)
        : directorySort,
  };
}
