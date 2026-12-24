import { organization } from "../../core/organizations/schema";
import { boolean, pgTable, text } from "drizzle-orm/pg-core";

/** Only lifecycle code creates bindings. Deleting one removes the namespace in the same transaction. */
export const workspaceSchemas = pgTable("workspace_schemas", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  schemaName: text("schema_name").notNull().unique(),
  contactsProvisioned: boolean("contacts_provisioned").notNull().default(false),
});
