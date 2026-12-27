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

export function recordUpdates<
  T extends z.ZodObject,
  Extra extends Record<string, z.ZodType> = Record<never, never>,
>(changes: T, extra?: Extra) {
  const update = z.strictObject({
    recordId: id,
    changes: changes.refine((value) => Object.keys(value).length > 0, "Supply at least one change"),
  });
  const batch = z.strictObject({
    requestId,
    updates: recordBatch(update, "recordId")
      .optional()
      .describe("Different changes per record. Omit when using recordIds and changes."),
    recordIds: recordBatch(id)
      .optional()
      .describe("Apply the same changes to every distinct ID, instead of updates."),
    changes: update.shape.changes.optional(),
  });
  return z.strictObject({ ...extra, ...batch.shape }).transform((value, ctx) => {
    // SAFETY: the schema combines these shapes, with the fixed batch fields taking precedence.
    const {
      updates,
      recordIds,
      changes: patch,
      ...envelope
    } = value as z.output<typeof batch> & { [K in keyof Extra]?: z.output<Extra[K]> };
    if (updates && !recordIds && !patch) return { ...envelope, updates };
    if (!updates && recordIds && patch) {
      if (new Set(recordIds).size !== recordIds.length) {
        ctx.addIssue({
          code: "custom",
          path: ["recordIds"],
          message: "Supply each record ID only once.",
        });
        return z.NEVER;
      }
      return { ...envelope, updates: recordIds.map((recordId) => ({ recordId, changes: patch })) };
    }
    ctx.addIssue({
      code: "custom",
      message: "Supply either updates or both recordIds and changes.",
    });
    return z.NEVER;
  });
}

export function recordBatchResult<T extends z.ZodType>(detail: T) {
  return z.object({ records: z.array(z.object({ recordId: id, detail })) });
}

export const recordBatchReturning = z
  .enum(["ids", "detail"])
  .optional()
  .describe("Omit for full detail. ids returns ordered recordIds without loading record details.");
export type RecordBatchReturning = z.infer<typeof recordBatchReturning>;

export function compactRecordBatchResult<T extends z.ZodType>(detail: T) {
  return recordBatchResult(detail)
    .extend({
      recordIds: recordBatch(id)
        .optional()
        .describe("Ordered IDs when returning ids; records is empty."),
    })
    .refine(
      ({ records, recordIds }) => !recordIds || records.length === 0,
      "Return either full records or compact recordIds, not both.",
    );
}

export function batchTargets(list: "records" | "updates", targets: readonly ToolTarget[]) {
  return targets.map((target) => ({ ...target, field: `${list}[].${target.field}` }));
}

export function batchShows(shows: NonNullable<ToolDefinition["shows"]>) {
  return shows.map((shown) => ({ ...shown, field: `records[].detail.${shown.field}` }));
}
