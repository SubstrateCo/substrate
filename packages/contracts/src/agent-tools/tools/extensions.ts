import { rowValues } from "../../objects/fields.ts";
import { id } from "./shared.ts";
import { z } from "zod";

export const scalarExtensionWrite = z
  .strictObject({
    expectedSchemaVersion: z.number().int().positive(),
    expectedVersion: z.number().int().nonnegative(),
    set: rowValues.optional(),
    clear: z.array(id).max(50).optional(),
  })
  .describe(
    "Patch existing scalar extension fields by field ID. Read schema metadata before creation, or get_records metadata.extensions for current values and versions before an update. No record references or actor assignments. Omitted fields stay unchanged; clear removes values. Creation requires expectedVersion 0.",
  );

export type ScalarExtensionWrite = z.output<typeof scalarExtensionWrite>;

export const scalarExtensionResult = z.object({
  schemaVersion: z.number().int().nonnegative(),
  version: z.number().int().nonnegative(),
  values: rowValues,
});
