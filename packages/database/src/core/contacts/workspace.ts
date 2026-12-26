import { workspaceSchemaName } from "../objects/storage/names";
import { companyColumns, contactAffiliationColumns } from "./companies.schema";
import { contactAddressColumns, contactUrlColumns } from "./details/details.schema";
import { contactColumns, contactIdentifierColumns } from "./schema";
import { pgSchema } from "drizzle-orm/pg-core";

export function workspaceContacts(organizationId: string) {
  const schema = pgSchema(workspaceSchemaName({ organizationId }));
  return {
    get contacts() {
      return schema.table("contacts", contactColumns());
    },
    get companies() {
      return schema.table("companies", companyColumns());
    },
    get contactIdentifiers() {
      return schema.table("contact_identifiers", contactIdentifierColumns());
    },
    get contactAddresses() {
      return schema.table("contact_addresses", contactAddressColumns());
    },
    get contactUrls() {
      return schema.table("contact_urls", contactUrlColumns());
    },
    get contactAffiliations() {
      return schema.table("contact_affiliations", contactAffiliationColumns());
    },
  };
}
