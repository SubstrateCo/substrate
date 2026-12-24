import { entities } from "../entities/schema";
import { entityType } from "../entities/type";
import { idColumn } from "../ids";
import { contacts } from "./schema";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export function companyColumns() {
  return {
    entityId: uuid("entity_id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    entityType: entityType("entity_type").notNull(),
    website: text("website"),
    domain: text("domain"),
    summary: text("summary").notNull().default(""),
  };
}

/** Customer businesses. Like contacts, every member of the organization reads and edits them. */
export const companies = pgTable("companies", companyColumns(), (t) => [
  foreignKey({
    columns: [t.organizationId, t.entityId, t.entityType],
    foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
  }).onDelete("cascade"),
  unique().on(t.organizationId, t.entityId),
  check("companies_type", sql`${t.entityType}::text = 'company'`),
]);

export function contactAffiliationColumns() {
  return {
    id: idColumn(),
    organizationId: text("organization_id").notNull(),
    contactEntityId: uuid("contact_entity_id").notNull(),
    companyEntityId: uuid("company_entity_id").notNull(),
    title: text("title").default("").notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
  };
}

/** The companies a contact works at or represents, with a job title and one primary company. */
export const contactAffiliations = pgTable(
  "contact_affiliations",
  contactAffiliationColumns(),
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.contactEntityId],
      foreignColumns: [contacts.organizationId, contacts.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.companyEntityId],
      foreignColumns: [companies.organizationId, companies.entityId],
    }).onDelete("cascade"),
    unique().on(t.organizationId, t.contactEntityId, t.companyEntityId),
    index("contact_affiliations_company_idx").on(t.organizationId, t.companyEntityId),
    uniqueIndex("contact_affiliations_primary_unique")
      .on(t.organizationId, t.contactEntityId)
      .where(sql`${t.isPrimary}`),
  ],
);
