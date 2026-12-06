import { organization } from "../../../core/organizations/schema";
import { integer, pgTable, text } from "drizzle-orm/pg-core";

export const crmSettings = pgTable("crm_settings", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  defaultCurrency: text("default_currency"),
  pipelineVersion: integer("pipeline_version").default(0).notNull(),
});
