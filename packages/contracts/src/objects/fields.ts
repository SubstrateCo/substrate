import { z } from "zod";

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
    // No domain currently supports deleting saved field definitions.
    canDelete: false,
  };
}
