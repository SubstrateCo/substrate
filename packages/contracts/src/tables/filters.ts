import { rowValues } from "../objects/fields.ts";
import { z } from "zod";

export const tableFilter = z.strictObject({
  fieldId: z.uuid(),
  operator: z.enum([
    "eq",
    "neq",
    "contains",
    "gt",
    "gte",
    "lt",
    "lte",
    "is_empty",
    "is_not_empty",
    "any_of",
    "none_of",
  ]),
  value: rowValues.valueType.optional(),
});
export type TableFilter = z.output<typeof tableFilter>;
