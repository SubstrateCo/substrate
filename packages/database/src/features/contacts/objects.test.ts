import { companyFields } from "@substrate/contracts/contacts/input";

import { companyObject, contactObject } from "../../core/contacts/objects";
import { companyHeader, companyHeaderOn } from "../../core/contacts/record";
import { workspaceContacts } from "../../core/contacts/workspace";
import { compileObjectQuery, normalizeObjectPatch, prepareObjectPatch } from "../../core/objects";
import { organizationApps } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { describe, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

describe("company storage", () => {
  const f = setupDatabase();
  const { companies } = workspaceContacts(f.orgA);

  test("company native projections stay identical in list, detail, writes and affiliations", async () => {
    const a = f.forActor(f.alice);
    const company = await a.companies.createCompany({
      name: " Customer ",
      domain: " example.com ",
      website: "https://example.com",
      summary: "A customer",
    });
    expect(company).toEqual({
      entityId: company.entityId,
      entityType: "company",
      organizationId: f.orgA,
      name: "Customer",
      domain: "example.com",
      website: "https://example.com",
      summary: "A customer",
      archivedAt: null,
    });
    const contact = await a.contacts.createContact({ displayName: "Buyer", notes: "Original" });
    await a.contacts.setAffiliation({
      contactEntityId: contact.entityId,
      companyEntityId: company.entityId,
      title: "Buyer",
      isPrimary: true,
    });
    expect(await a.companies.listCompanies()).toEqual([company]);
    expect(await a.companies.companyListPage()).toEqual([
      {
        entityId: company.entityId,
        name: "Customer",
        domain: "example.com",
        archivedAt: null,
      },
    ]);
    expect((await a.contacts.getContact(contact.entityId)).affiliations[0]!.company).toEqual(
      company,
    );
    expect((await a.companies.getCompany(company.entityId)).contacts[0]!.contact).toEqual(contact);
    expect((await a.contacts.listContacts())[0]!.contact).toEqual(contact);

    await f.db
      .update(organizationApps)
      .set({ enabled: false })
      .where(
        and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "calendar")),
      );
    const updated = await f.forActor(f.bob).companies.updateCompany(company.entityId, {
      name: "Changed",
      domain: company.domain,
      website: company.website,
      summary: company.summary,
    });
    expect(updated).toEqual({ ...company, name: "Changed" });
    expect((await a.companies.getCompany(company.entityId)).company).toEqual(updated);
  });

  test("company write partitions do not rewrite domain columns for a name-only edit", async () => {
    const a = f.forActor(f.alice);
    const company = await a.companies.createCompany({ name: "Customer", summary: "Original" });
    const tuple = () =>
      f.db.execute(
        sql`SELECT xmin::text, ctid::text FROM ${companies} WHERE entity_id = ${company.entityId}`,
      );
    const before = await tuple();
    const renamed = await a.companies.updateCompany(company.entityId, {
      name: " Renamed ",
      summary: "Original",
    });
    expect(renamed).toEqual({ ...company, name: "Renamed" });
    expect(await tuple()).toEqual(before);
    expect((await a.activity.list(company.entityId)).items[0]).toMatchObject({
      action: "updated",
      changedFields: ["name"],
    });
  });

  test("company definition binds projection and filtering to native storage", async () => {
    const a = f.forActor(f.alice);
    await a.companies.createCompany({ name: "Other", domain: "other.test" });
    await a.companies.createCompany({ name: "Customer", domain: "example.com" });
    const definition = companyObject(f.orgA);
    const query = compileObjectQuery(definition, {
      fieldIds: ["name", "domain"],
      filters: [{ fieldId: "domain", operator: "eq", value: " example.com " }],
    });
    const selected = await f.db
      .select(query.selection)
      .from(companies)
      .innerJoin(companyHeader, companyHeaderOn(companies))
      .where(and(eq(companies.organizationId, f.orgA), query.where));
    expect(selected).toEqual([{ name: "Customer", domain: "example.com" }]);
  });
});

test("company definition normalizes native edits into header and domain partitions", () => {
  const plan = prepareObjectPatch(
    companyObject("org-a"),
    {
      name: "Customer",
      domain: "example.com",
      website: null,
      summary: "",
    },
    companyFields.parse({ name: " Renamed ", domain: " changed.test " }),
  );
  expect(plan.partitions.get("header")).toEqual({ name: "Renamed" });
  expect(plan.partitions.get("domain")).toEqual({ domain: "changed.test" });
  expect(plan.changes.map((change) => change.fieldId)).toEqual(["name", "domain"]);
});

test("contact descriptive patches keep omission distinct from clearing and reject native identity", () => {
  const definition = contactObject("org-a");
  const before = { displayName: "Buyer", givenName: "Ada", notes: "Original" };
  const plan = prepareObjectPatch(definition, before, {
    displayName: " Buyer ",
    givenName: undefined,
    notes: null,
  });
  expect(plan.after).toEqual({ displayName: "Buyer", givenName: "Ada", notes: null });
  expect(plan.changes).toEqual([
    {
      fieldId: "notes",
      partition: "domain",
      before: "Original",
      after: null,
    },
  ]);
  for (const key of ["actorEntityId", "entityId", "isPrimary", "archivedAt"]) {
    expect(() => normalizeObjectPatch(definition, { [key]: "not a descriptive field" })).toThrow(
      "is not in this object",
    );
  }
});
