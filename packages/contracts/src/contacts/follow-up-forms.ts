import { createTaskFields } from "../tasks/input.ts";
import { z } from "zod";

export const followUpFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Enter a follow-up title.")
    .max(createTaskFields.shape.title.maxLength!),
  projectId: z.string().min(1, "Choose a project."),
  dueDate: z.union([z.literal(""), createTaskFields.shape.dueDate.unwrap().unwrap()]),
  description: createTaskFields.shape.description.unwrap(),
  consent: z.boolean().refine((consent) => consent, "Approve sharing this task with the project."),
});

type FollowUpFormValues = z.input<typeof followUpFormSchema>;

export function toFollowUpFields(values: FollowUpFormValues) {
  return {
    projectEntityId: values.projectId,
    title: values.title.trim(),
    description: values.description.trim(),
    dueDate: values.dueDate || null,
    consentToTaskAudience: true as const,
  };
}
