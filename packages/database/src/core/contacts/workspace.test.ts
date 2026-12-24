import { workspaceSchemaName } from "../objects/storage/names";
import { companyProjections, contactProjections } from "./objects";
import { workspaceContacts } from "./workspace";
import { expect, test } from "bun:test";
import { getTableUniqueName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

test("contact and company projections keep shared titles and select local profile data", () => {
  const schema = workspaceSchemaName({ organizationId: "org" });
  const contact = contactProjections("org");
  const company = companyProjections("org");
  const dialect = new PgDialect();
  expect(dialect.sqlToQuery(contact.full.notes).sql).toContain(`"${schema}"."contacts"."notes"`);
  expect(getTableUniqueName(contact.picker.entityId.table)).toBe(`${schema}.contacts`);
  expect(dialect.sqlToQuery(company.full.summary).sql).toContain(
    `"${schema}"."companies"."summary"`,
  );
  expect(dialect.sqlToQuery(company.full.website).sql).toContain(
    `"${schema}"."companies"."website"`,
  );
  expect(dialect.sqlToQuery(company.picker.domain).sql).toContain(
    `"${schema}"."companies"."domain"`,
  );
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
