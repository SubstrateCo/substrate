import { workspaceSchemaName } from "../objects/storage/names";
import { workspaceContacts } from "./workspace";
import { expect, test } from "bun:test";
import { getTableUniqueName } from "drizzle-orm";

test("contact records, details and relationship tables all resolve in the selected workspace", () => {
  for (const organizationId of ["first", "second"]) {
    const schema = workspaceSchemaName({ organizationId });
    const tables = workspaceContacts(organizationId);
    expect(
      Object.fromEntries(
        Object.entries(tables).map(([key, table]) => [key, getTableUniqueName(table)]),
      ),
    ).toEqual({
      contacts: `${schema}.contacts`,
      companies: `${schema}.companies`,
      contactIdentifiers: `${schema}.contact_identifiers`,
      contactAddresses: `${schema}.contact_addresses`,
      contactUrls: `${schema}.contact_urls`,
      contactAffiliations: `${schema}.contact_affiliations`,
      contactInteractions: `${schema}.contact_interactions`,
      interactionParticipants: `${schema}.interaction_participants`,
    });
  }
});
