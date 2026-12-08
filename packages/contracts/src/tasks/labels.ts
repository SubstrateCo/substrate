import { z } from "zod";

const labelFields = {
  name: z.string().trim().min(1, "Enter a label name.").max(80, "Use 80 characters or fewer."),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit hex color, such as #ef4444."),
};

export const newProjectLabel = z.strictObject(labelFields);
export const projectLabel = z.strictObject({ id: z.uuid(), ...labelFields });
export type ProjectLabel = z.infer<typeof projectLabel>;
export const projectLabels = z.array(projectLabel).max(100);
export const taskLabelIds = z
  .array(z.uuid())
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, "Supply each label ID only once.");
export const taskLabelChanges = z
  .strictObject({
    add: z.array(newProjectLabel).min(1).max(100).optional(),
    update: z
      .array(
        z
          .strictObject({
            id: z.uuid(),
            ...newProjectLabel.partial().shape,
          })
          .refine(
            (value) => value.name !== undefined || value.color !== undefined,
            "Supply a name or color.",
          ),
      )
      .min(1)
      .max(100)
      .optional(),
    remove: taskLabelIds.refine((ids) => ids.length > 0, "Supply a label ID.").optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Supply add, update or remove.");
export type TaskLabelChanges = z.infer<typeof taskLabelChanges>;
