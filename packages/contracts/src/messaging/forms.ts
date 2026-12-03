import type { PickedRecipient } from "../people/picker";
import { conversationInput, messagingLimits, type StartableConversationKind } from "./input";
import { z } from "zod";

export function createConversationFormSchema(kind: StartableConversationKind) {
  return z.object({
    name:
      kind === "channel"
        ? z
            .string()
            .trim()
            .min(1, "Enter a channel name.")
            .max(80, "Use 80 characters or fewer.")
            .pipe(conversationInput.shape.name.unwrap())
        : z.string().trim().max(80, "Use 80 characters or fewer."),
    recipients: z.custom<PickedRecipient[]>().superRefine((recipients, context) => {
      let message: string | undefined;
      if (recipients.length > messagingLimits.recipients)
        message = `Add no more than ${messagingLimits.recipients} people.`;
      else if (kind === "dm" && recipients.length !== 1) message = "Choose a person to message.";
      else if (kind === "agent_dm" && (recipients.length !== 1 || !recipients[0]?.agent))
        message = "Choose one of your agents.";
      else if (kind === "group" && recipients.length < 2)
        message = "Choose at least two people for a group message.";
      if (message) context.addIssue({ code: "custom", message });
    }),
    isPrivate: z.boolean(),
    shareHistory: z.boolean(),
  });
}

export const addMembersFormSchema = z.object({
  recipients: z
    .custom<PickedRecipient[]>()
    .refine((recipients) => recipients.length > 0, "Choose at least one person."),
  shareHistory: z.boolean(),
});

export const sharingInvitationFormSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter an email address.")
    .pipe(z.email("Enter a complete email address.")),
  confirmed: z
    .boolean()
    .refine((confirmed) => confirmed, "Confirm that invited people can read all earlier messages."),
});
