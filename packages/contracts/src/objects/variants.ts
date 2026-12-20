import { z } from "zod";

const name = z.string().trim().min(1);
const fieldIds = z.array(z.string().min(1));
const revision = z.number().int().min(0);

export const variantField = z.strictObject({
  fieldId: z.string().min(1),
  required: z.boolean().optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional(),
});
export type VariantField = z.infer<typeof variantField>;

export const recordVariant = z.strictObject({
  id: z.uuid(),
  name,
  icon: z.string().min(1).optional(),
  color: z.string().min(1).optional(),
  retired: z.boolean().optional(),
  fields: z.array(variantField),
  lifecycleId: z.uuid().optional(),
});
export type RecordVariant = z.infer<typeof recordVariant>;

export const lifecycleState = z.strictObject({
  id: z.uuid(),
  name,
  color: z.string().min(1).optional(),
  retired: z.boolean().optional(),
  terminal: z.boolean().optional(),
  category: z.string().min(1),
  requiredFieldIds: fieldIds.optional(),
});
export type LifecycleState = z.infer<typeof lifecycleState>;

export const lifecycle = z.strictObject({
  id: z.uuid(),
  name,
  initialStateId: z.uuid(),
  states: z.array(lifecycleState).min(1),
  transitions: z
    .array(
      z.strictObject({
        from: z.uuid(),
        to: z.uuid(),
        requiredFieldIds: fieldIds.optional(),
      }),
    )
    .optional(),
});
export type Lifecycle = z.infer<typeof lifecycle>;

export const variantCatalog = z.strictObject({
  defaultVariantId: z.uuid().optional(),
  variants: z.array(recordVariant),
  lifecycles: z.array(lifecycle),
});
export type VariantCatalog = z.infer<typeof variantCatalog>;

export const variantWrite = z.strictObject({
  variantId: z.uuid().optional(),
  stateId: z.uuid().optional(),
  expectedRevision: revision,
  expectedVersion: revision,
});
export type VariantWrite = z.infer<typeof variantWrite>;

export const variantSelection = z.strictObject({
  variantId: z.uuid(),
  stateId: z.uuid().optional(),
  revision,
  version: revision,
});
export type VariantSelection = z.infer<typeof variantSelection>;

export const variantMetadata = z.strictObject({
  catalog: variantCatalog,
  revision,
  selection: variantSelection.optional(),
  availableStateIds: z.array(z.uuid()),
});
export type VariantMetadata = z.infer<typeof variantMetadata>;
