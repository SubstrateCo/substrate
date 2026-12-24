import { headerAlias, headerOn } from "../entities/header";
import { companies } from "./companies.schema";
import { contacts } from "./schema";

export const contactHeader = headerAlias("contact_header");
export const contactHeaderOn = headerOn(contactHeader, contacts);

export const companyHeader = headerAlias("company_header");
export const companyHeaderOn = headerOn(companyHeader, companies);

export type CompanyRow = Pick<
  typeof companies.$inferSelect,
  "entityId" | "organizationId" | "entityType" | "website" | "domain" | "summary"
> & { name: string; archivedAt: Date | null };
