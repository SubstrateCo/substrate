import { interactionFields } from "./interactions.ts";
import { z } from "zod";

const fields = interactionFields.shape;

/** The value of a datetime-local field for an instant, in the viewer's time zone. */
export function localDateTime(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** A datetime-local value, read in the viewer's time zone, as a UTC timestamp. */
export function utcDateTime(value: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

const participant = z.object({ contactEntityId: z.uuid(), name: z.string() });
const participantList = z.array(participant).max(50);
const instant = (message: string) =>
  z.string().refine((value) => fields.occurredAt.safeParse(utcDateTime(value)).success, message);

/**
 * The interaction dialogs' fields. Each option turns on the rules for fields that dialog shows:
 * an edit of a recorded interaction changes only its summary, and a publication needs a source
 * message and consent.
 */
export function interactionFormSchema({
  participants = true,
  times = true,
  publication = false,
}: { participants?: boolean; times?: boolean; publication?: boolean } = {}) {
  return z
    .object({
      participants: participants ? participantList.min(1, "Add a contact.") : participantList,
      kind: fields.kind,
      occurredAt: times ? instant("Choose when it happened.") : z.string(),
      endedAt: times ? z.union([z.literal(""), instant("Enter a valid end time.")]) : z.string(),
      summary: z
        .string()
        .trim()
        .min(1, publication ? "Enter the approved summary." : "Enter a summary.")
        .max(fields.summary.maxLength!),
      messageId: publication ? z.uuid("Choose a source message.") : z.string(),
      consent: publication
        ? z.literal(true, "Approve this summary before you publish it.")
        : z.boolean(),
    })
    .refine(
      ({ occurredAt, endedAt }) =>
        !times || !endedAt || !occurredAt || Date.parse(endedAt) >= Date.parse(occurredAt),
      { path: ["endedAt"], message: "Choose an end time after it started." },
    );
}

export type InteractionFormValues = z.input<ReturnType<typeof interactionFormSchema>>;

/** The shared interaction fields of a create, publish or update request. */
export function toInteractionInput(values: InteractionFormValues) {
  return {
    participants: values.participants.map((participant) => participant.contactEntityId),
    kind: values.kind,
    occurredAt: utcDateTime(values.occurredAt) ?? "",
    endedAt: utcDateTime(values.endedAt),
    summary: values.summary.trim(),
  };
}
