import { headerAlias, headerOn } from "../entities/header";
import { companies } from "./companies.schema";
import { contacts } from "./schema";
import { getTableColumns } from "drizzle-orm";

export const contactHeader = headerAlias("contact_header");
export const contactHeaderOn = headerOn(contactHeader, contacts);

/** A contact with its header fields under their API names. Join `contactHeader` to read it. */
export const contactRecord = {
  ...getTableColumns(contacts),
  displayName: contactHeader.title,
  archivedAt: contactHeader.archivedAt,
};

export const companyHeader = headerAlias("company_header");
export const companyHeaderOn = headerOn(companyHeader, companies);

/** A company with its header fields under their API names. Join `companyHeader` to read it. */
export const companyRecord = {
  entityId: companies.entityId,
  organizationId: companies.organizationId,
  entityType: companies.entityType,
  website: companies.website,
  domain: companies.domain,
  summary: companies.summary,
  name: companyHeader.title,
  archivedAt: companyHeader.archivedAt,
};
export type CompanyRow = Pick<
  typeof companies.$inferSelect,
  "entityId" | "organizationId" | "entityType" | "website" | "domain" | "summary"
> & { name: string; archivedAt: Date | null };
