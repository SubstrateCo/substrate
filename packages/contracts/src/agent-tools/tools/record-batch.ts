import { id, requestId, type ToolDefinition, type ToolTarget } from "./shared.ts";
import { z } from "zod";

export const maxRecordBatch = 100;

export function recordBatch<T extends z.ZodType>(item: T, key?: keyof z.output<T>) {
  const items = z.array(item).min(1).max(maxRecordBatch);
  if (!key) return items;
  return items.refine(
    (values) => new Set(values.map((value) => value[key])).size === values.length,
    "Supply each record ID only once.",
  );
}

export function recordUpdates<T extends z.ZodObject>(changes: T) {
  const update = z.strictObject({
    recordId: id,
    changes: changes.refine((value) => Object.keys(value).length > 0, "Supply at least one change"),
  });
  return z.strictObject({ requestId, updates: recordBatch(update, "recordId") });
}

export function recordBatchResult<T extends z.ZodType>(detail: T) {
  return z.object({ records: z.array(z.object({ recordId: id, detail })) });
}

export function batchTargets(list: "records" | "updates", targets: readonly ToolTarget[]) {
  return targets.map((target) => ({ ...target, field: `${list}[].${target.field}` }));
}

export function batchShows(shows: NonNullable<ToolDefinition["shows"]>) {
  return shows.map((shown) => ({ ...shown, field: `records[].detail.${shown.field}` }));
}
