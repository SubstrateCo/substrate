import { agentAvatarCode } from "../agents/avatar";
import { messagingLimits, type StartableConversationKind } from "./input";
import { z } from "zod";

const personRecipient = z.object({
  email: z.email().max(320),
  person: z
    .object({
      id: z.string().min(1),
      name: z.string(),
      email: z.email(),
      image: z.string().nullable().optional(),
    })
    .optional(),
  agent: z.never().optional(),
});
const agentRecipient = z.object({
  agent: z.object({ id: z.string().min(1), name: z.string(), avatar: agentAvatarCode }),
  email: z.never().optional(),
  person: z.never().optional(),
});
const recipientsSchema = z.array(z.union([personRecipient, agentRecipient]));

export function createConversationFormSchema(kind: StartableConversationKind) {
  return z.object({
    name:
      kind === "channel"
        ? z.string().trim().min(1, "Enter a channel name.").max(80, "Use 80 characters or fewer.")
        : z.string().trim().max(80, "Use 80 characters or fewer."),
    recipients: recipientsSchema.superRefine((recipients, context) => {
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
  });
}

export type ConversationDraft = z.infer<ReturnType<typeof createConversationFormSchema>>;

export const addMembersFormSchema = z.object({
  recipients: recipientsSchema.refine(
    (recipients) => recipients.length > 0,
    "Choose at least one person.",
  ),
});
