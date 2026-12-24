import { workspaceSchemaName } from "../objects/storage/names";
import { companyProjections, contactProjections } from "./objects";
import { workspaceContacts } from "./workspace";
import { expect, test } from "bun:test";
import { getTableUniqueName } from "drizzle-orm";

test("contact and company projections keep shared titles and select local profile data", () => {
  const schema = workspaceSchemaName({ organizationId: "org" });
  const contact = contactProjections("org");
  const company = companyProjections("org");
  expect(getTableUniqueName(contact.full.notes.table)).toBe(`${schema}.contacts`);
  expect(getTableUniqueName(contact.picker.entityId.table)).toBe(`${schema}.contacts`);
  expect(getTableUniqueName(company.full.summary.table)).toBe(`${schema}.companies`);
  expect(getTableUniqueName(company.picker.domain.table)).toBe(`${schema}.companies`);
  expect(getTableUniqueName(contact.full.displayName.table)).toBe("public.contact_header");
  expect(getTableUniqueName(company.full.name.table)).toBe("public.company_header");
});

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
