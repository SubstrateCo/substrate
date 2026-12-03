import { createTaskFields } from "../tasks/input.ts";
import { crmWrite, dealFields } from "./input.ts";
import { z } from "zod";

const deal = dealFields.shape;
const settingsFields = crmWrite.options[1].shape;
const assignOwnerFields = crmWrite.options[3].shape;
const transitionFields = crmWrite.options[5].shape;
const stageFields = crmWrite.options[8].shape.stages.element.shape;
// Checks that compare fields run even when another field is invalid.
const always = { when: () => true };

/** Text that may stay empty, or else must match the API field. */
function optionalText(schema: z.ZodType<string>, message: string) {
  return z
    .string()
    .trim()
    .refine((value) => value === "" || schema.safeParse(value).success, message);
}

export function dealFormSchema({ creating }: { creating: boolean }) {
  return z
    .object({
      title: z.string().trim().min(1, "Enter a deal title.").max(deal.title.maxLength!),
      companyId: z.string(),
      contactId: z.string(),
      stageId: z.string().min(1, "Choose a stage for this deal."),
      amount: optionalText(
        deal.amount.unwrap().unwrap(),
        "Use a positive amount or zero with up to four decimal places.",
      ),
      currency: optionalText(
        deal.currency.unwrap().unwrap(),
        "Use a three-letter currency code, like USD.",
      ),
      closeDate: z.union([z.literal(""), deal.expectedCloseDate.unwrap().unwrap()]),
      summary: deal.summary.unwrap(),
    })
    .refine((value) => !creating || value.companyId !== "" || value.contactId !== "", {
      ...always,
      message: "Choose a company or contact for this deal.",
      path: ["companyId"],
    })
    .refine((value) => value.amount.trim() === "" || value.currency.trim() !== "", {
      ...always,
      message: "Choose a currency for this amount.",
      path: ["currency"],
    });
}

export type DealFormValues = z.input<ReturnType<typeof dealFormSchema>>;

export function toDealFields(values: DealFormValues) {
  const amount = values.amount.trim() || null;
  return {
    title: values.title.trim(),
    companyEntityId: values.companyId || null,
    primaryContactEntityId: values.contactId || null,
    stageId: values.stageId,
    amount,
    currency: amount === null ? null : values.currency.trim() || null,
    expectedCloseDate: values.closeDate || null,
    summary: values.summary.trim(),
  };
}

export const dealTransitionFormSchema = z
  .object({
    stageId: transitionFields.stageId,
    outcome: transitionFields.outcome,
    lostReason: z.string().max(transitionFields.lostReason.unwrap().unwrap().maxLength!),
  })
  .refine((value) => value.outcome !== "lost" || value.lostReason.trim() !== "", {
    ...always,
    message: "Enter a lost reason.",
    path: ["lostReason"],
  });

export type DealTransitionFormValues = z.input<typeof dealTransitionFormSchema>;

export function toDealTransitionInput(values: DealTransitionFormValues) {
  return {
    stageId: values.stageId,
    outcome: values.outcome,
    lostReason: values.outcome === "lost" ? values.lostReason.trim() || null : null,
  };
}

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

export type FollowUpFormValues = z.input<typeof followUpFormSchema>;

export function toFollowUpFields(values: FollowUpFormValues) {
  return {
    projectEntityId: values.projectId,
    title: values.title.trim(),
    description: values.description.trim(),
    dueDate: values.dueDate || null,
    consentToTaskAudience: true as const,
  };
}

export const recordOwnerFormSchema = z.object({
  personId: assignOwnerFields.ownerActorEntityId,
  decision: assignOwnerFields.accessDecision,
});

export type RecordOwnerFormValues = z.input<typeof recordOwnerFormSchema>;

export const crmDefaultsFormSchema = z.object({
  currency: z.union([z.literal(""), settingsFields.defaultCurrency.unwrap()]),
});

export const pipelineFormSchema = z.object({
  stages: z
    .array(
      z.object({
        key: z.string(),
        id: stageFields.id,
        name: z
          .string()
          .trim()
          .min(1, "Enter a name for each stage.")
          .max(stageFields.name.maxLength!),
      }),
    )
    .min(1)
    .max(20),
});

export type PipelineFormValues = z.input<typeof pipelineFormSchema>;

export function toStagesInput(values: PipelineFormValues) {
  return values.stages.map(({ id, name }) => ({ id, name: name.trim() }));
}
