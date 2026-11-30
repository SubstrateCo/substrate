import {
  companyFields,
  contactFields,
  type CompanyWrite,
  type ContactWrite,
} from "@substrate/contracts/contacts/input";
import type { CrmFromMessage } from "@substrate/contracts/crm/from-message";
import { dealFields, type CrmWrite } from "@substrate/contracts/crm/input";

export type MessageRecordDraft = Extract<
  CrmWrite | CompanyWrite | ContactWrite,
  { action: "createCompany" | "createContact" | "createDeal" }
>;

export function messageRecordInput(
  messageId: string,
  requestId: string,
  draft: MessageRecordDraft,
): CrmFromMessage {
  const source = {
    organizationId: draft.organizationId,
    messageId,
    requestId,
    consentToRecordAudience: true as const,
    associate: false,
  };
  switch (draft.action) {
    case "createCompany":
      return { ...source, kind: "company", fields: companyFields.parse(draft) };
    case "createContact":
      return { ...source, kind: "contact", fields: contactFields.parse(draft) };
    case "createDeal":
      return { ...source, kind: "deal", fields: dealFields.parse(draft) };
  }
}
