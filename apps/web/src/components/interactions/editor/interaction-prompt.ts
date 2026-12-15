import type { ActionPrompt } from "@/lib/agents/action-prompt";
import { recordPrompt } from "@/lib/agents/action-prompt";

export function newInteractionPrompt(contact?: {
  contactEntityId: string;
  name: string;
}): ActionPrompt {
  return contact
    ? recordPrompt(
        "contact",
        contact.contactEntityId,
        contact.name,
        (token) =>
          `Log an interaction with ${token}. Type, when it happened and what we discussed: `,
      )
    : {
        body: "Log a customer interaction. Contacts, type, when it happened and what we discussed: ",
      };
}

export function editInteractionPrompt(interaction: {
  entityId: string;
  summary: string;
  origin?: string;
}): ActionPrompt {
  return recordPrompt(
    "contact_interaction",
    interaction.entityId,
    interaction.summary || "Interaction",
    (token) =>
      interaction.origin === "manual"
        ? `Update ${token}. Changes to the summary, participants or time: `
        : `Update only the summary of ${token}, keeping its synced participants and times. New summary: `,
  );
}
