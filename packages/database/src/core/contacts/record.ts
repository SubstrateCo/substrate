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
  ...getTableColumns(companies),
  name: companyHeader.title,
  archivedAt: companyHeader.archivedAt,
};
export type CompanyRow = typeof companies.$inferSelect & { name: string; archivedAt: Date | null };
