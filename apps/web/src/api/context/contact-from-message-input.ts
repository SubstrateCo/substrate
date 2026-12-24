import type { ContactFromMessage } from "@substrate/contracts/contacts/from-message";
import {
  companyCreate,
  contactFields,
  type CompanyWrite,
  type ContactWrite,
} from "@substrate/contracts/contacts/input";

export type MessageRecordDraft = Extract<
  CompanyWrite | ContactWrite,
  { action: "createCompany" | "createContact" }
>;

export function messageRecordInput(
  messageId: string,
  requestId: string,
  draft: MessageRecordDraft,
): ContactFromMessage {
  const source = {
    organizationId: draft.organizationId,
    messageId,
    requestId,
    consentToRecordAudience: true as const,
    associate: false,
  };
  switch (draft.action) {
    case "createCompany":
      return { ...source, kind: "company", fields: companyCreate.strip().parse(draft) };
    case "createContact":
      return { ...source, kind: "contact", fields: contactFields.parse(draft) };
  }
}
