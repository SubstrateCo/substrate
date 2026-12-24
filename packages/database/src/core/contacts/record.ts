import { headerAlias, headerOn } from "../entities/header";
import type { workspaceContacts } from "./workspace";

type Tables = ReturnType<typeof workspaceContacts>;

export const contactHeader = headerAlias("contact_header");
export const contactHeaderOn = (contacts: Tables["contacts"]) => headerOn(contactHeader, contacts);

export const companyHeader = headerAlias("company_header");
export const companyHeaderOn = (companies: Tables["companies"]) =>
  headerOn(companyHeader, companies);

export type CompanyRow = Pick<
  Tables["companies"]["$inferSelect"],
  "entityId" | "organizationId" | "entityType" | "website" | "domain" | "summary"
> & { name: string; archivedAt: Date | null };
