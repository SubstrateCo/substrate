import type { DealOutcome } from "@substrate/contracts/crm/input";

import { companies } from "../../core/contacts/companies.schema";
import { contacts } from "../../core/contacts/schema";
import { entities } from "../../core/entities/schema";
import { entityType } from "../../core/entities/type";
import { idColumn } from "../../core/ids";
import { organization } from "../../core/organizations/schema";
import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uuid,
  timestamp,
  integer,
  numeric,
  date,
  boolean,
  foreignKey,
  unique,
  check,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";

export const crmStages = pgTable(
  "crm_stages",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    retired: boolean("retired").default(false).notNull(),
  },
  (t) => [unique().on(t.organizationId, t.id)],
);
export const crmDeals = pgTable(
  "crm_deals",
  {
    entityId: uuid("entity_id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    entityType: entityType("entity_type").notNull(),
    companyEntityId: uuid("company_entity_id"),
    stageId: uuid("stage_id").notNull(),
    outcome: text("outcome").$type<DealOutcome>().default("open").notNull(),
    amount: numeric("amount", { precision: 19, scale: 4 }),
    currency: text("currency"),
    expectedCloseDate: date("expected_close_date"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    summary: text("summary").default("").notNull(),
    lostReason: text("lost_reason"),
    version: integer("version").default(1).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.entityId, t.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.companyEntityId],
      foreignColumns: [companies.organizationId, companies.entityId],
    }),
    foreignKey({
      columns: [t.organizationId, t.stageId],
      foreignColumns: [crmStages.organizationId, crmStages.id],
    }),
    unique().on(t.organizationId, t.entityId),
    check("crm_deal_type", sql`${t.entityType}::text = 'deal'`),
    check(
      "crm_deal_money",
      sql`(${t.amount} is null and ${t.currency} is null) or (${t.amount} is not null and ${t.currency} is not null and ${t.amount} >= 0 and ${t.currency} ~ '^[A-Z]{3}$')`,
    ),
    check("crm_deal_outcome", sql`(${t.outcome} = 'open') = (${t.closedAt} is null)`),
    index("crm_deals_stage_idx").on(t.organizationId, t.stageId),
    // Deleting a company checks for its deals without reading the organization's other deals.
    index("crm_deals_company_idx")
      .on(t.organizationId, t.companyEntityId)
      .where(sql`${t.companyEntityId} IS NOT NULL`),
  ],
);
export const crmDealContacts = pgTable(
  "crm_deal_contacts",
  {
    organizationId: text("organization_id").notNull(),
    dealEntityId: uuid("deal_entity_id").notNull(),
    contactEntityId: uuid("contact_entity_id").notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.dealEntityId],
      foreignColumns: [crmDeals.organizationId, crmDeals.entityId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.contactEntityId],
      foreignColumns: [contacts.organizationId, contacts.entityId],
    }),
    primaryKey({ columns: [t.organizationId, t.dealEntityId, t.contactEntityId] }),
    // Deleting a contact checks for its deal roles; the key above leads with the deal.
    index("crm_deal_contacts_contact_idx").on(t.organizationId, t.contactEntityId),
  ],
);
