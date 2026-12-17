import type { getCompany, getContact } from "@/api/contacts/requests";
import type { getDeal } from "@/api/crm/requests";

export type CompanyEditorRecord = Pick<
  Awaited<ReturnType<typeof getCompany>>["company"],
  "entityId" | "name" | "website" | "domain" | "summary"
>;

export type ContactEditorRecord = Pick<
  Awaited<ReturnType<typeof getContact>>["profile"],
  "entityId" | "displayName" | "notes"
>;

export type DealEditorRecord = Pick<
  Awaited<ReturnType<typeof getDeal>>["deal"],
  | "entityId"
  | "title"
  | "companyEntityId"
  | "stageId"
  | "amount"
  | "currency"
  | "expectedCloseDate"
  | "summary"
  | "version"
> & {
  companyName?: string;
  contactEntityIds: string[];
  primaryContactEntityId: string | null;
  primaryContactName?: string;
};

export type EditorRecord =
  | { kind: "companies"; record?: CompanyEditorRecord }
  | { kind: "contacts"; record?: ContactEditorRecord }
  | { kind: "deals"; record?: DealEditorRecord; defaultCurrency?: string | null };

export type RecordCreate = Extract<
  CompanyWrite | ContactWrite | CrmWrite,
  { action: "createCompany" | "createContact" | "createDeal" }
>;
import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";
import type { CrmWrite } from "@substrate/contracts/crm/input";
