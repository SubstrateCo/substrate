import { z } from "zod";

export const fieldAvailabilityObject = z.enum([
  "task",
  "project",
  "contact",
  "company",
  "contact_interaction",
]);

export const changeObjectFieldAvailabilityInput = z
  .strictObject({
    objectKey: fieldAvailabilityObject,
    fieldId: z.string().min(1).max(100),
    action: z.enum(["retire", "restore"]),
    expectedSchemaVersion: z.number().int().nonnegative(),
    projectEntityId: z.uuid().toLowerCase().optional(),
  })
  .refine(({ objectKey, projectEntityId }) => !projectEntityId || objectKey === "task");
export type ChangeObjectFieldAvailability = z.infer<typeof changeObjectFieldAvailabilityInput>;

/** Definition deletion is independent of writing, clearing or hiding a value. */
export const fieldDeletion = z.object({
  requiredForIdentity: z.boolean(),
  canDelete: z.literal(false),
});
export type FieldDeletion = z.infer<typeof fieldDeletion>;

export function fieldDeletionPolicy(
  definition: { readonly primaryFieldId?: string },
  fieldId: string,
): FieldDeletion {
  return {
    requiredForIdentity: definition.primaryFieldId === fieldId,
    // Discovery does not grant access to the internal retirement command.
    canDelete: false,
  };
}
