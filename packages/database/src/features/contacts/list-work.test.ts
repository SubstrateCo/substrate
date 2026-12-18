import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { readBaseline } from "../../testing/read-baseline";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
/** The JSON size of a list page, as the HTTP response sends it. */
const bytes = (page: object[]) => Buffer.byteLength(JSON.stringify(page));

test("a contact list page carries only the fields the lists show", async () => {
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT id, ${f.orgA}, 'contact', id, 'Ada Lovelace ' || n FROM (
        SELECT gen_random_uuid() AS id, n FROM generate_series(1, 100) n
      ) ids RETURNING entity_id
    )
    INSERT INTO contacts (entity_id, organization_id, given_name, middle_name, family_name,
      name_prefix, name_suffix, nickname, notes)
    SELECT entity_id, ${f.orgA}, 'Ada', 'King', 'Lovelace', 'Lady', 'Countess', 'Ada', 'Met at the conference.'
    FROM made`);
  const contacts = f.forActor(f.alice).contacts;
  const full = await contacts.listContacts({ limit: 100 });
  const page = await contacts.contactListPage({ limit: 100 });
  expect(page.map((row) => row.contact.entityId)).toEqual(full.map((row) => row.contact.entityId));
  expect(page).toHaveLength(100);
  await readBaseline(
    "contact list, 100 contacts",
    () => contacts.contactListPage({ limit: 100 }),
    page,
  );
  expect(page[0]).toEqual({
    contact: {
      entityId: full[0]!.contact.entityId,
      displayName: full[0]!.contact.displayName,
      givenName: "Ada",
      familyName: "Lovelace",
      notes: "Met at the conference.",
    },
    archivedAt: null,
  });
  // 33,593 bytes before, 18,893 after, for this page of 100.
  expect(bytes(page)).toBeLessThan(bytes(full) * 0.6);
});

test("a company list page carries only the name and domain the lists show", async () => {
  const companies = f.forActor(f.alice).companies;
  for (let index = 0; index < 10; index++)
    await companies.createCompany({
      name: `Customer ${index}`,
      website: "https://customer.example",
      domain: "customer.example",
      summary: "A long-standing customer with a yearly plan and two offices.",
    });
  const full = await companies.listCompanies({ limit: 100 });
  const page = await companies.companyListPage({ limit: 100 });
  expect(page).toEqual(
    full.map(({ entityId, name, domain, archivedAt }) => ({ entityId, name, domain, archivedAt })),
  );
  expect(bytes(page)).toBeLessThan(bytes(full) * 0.5);
});

test("a deal list page names no company, so it reads no companies and carries less", async () => {
  const a = f.forActor(f.alice);
  const [stage] = await a.crm.ensurePipeline();
  const account = await a.companies.createCompany({ name: "Customer" });
  for (let index = 0; index < 20; index++)
    await a.crm.createDeal({
      title: `Sale ${index}`,
      companyEntityId: account.entityId,
      stageId: stage!.id,
      amount: "1000",
      currency: "USD",
      summary: "Renewal of the yearly plan with two more seats and onboarding.",
    });
  const full = await a.crm.listDeals({ limit: 100 });
  const page = await measureDatabaseWork(() => a.crm.dealListPage({ limit: 100 }));
  expect(page.result.map((deal) => deal.entityId)).toEqual(full.map((deal) => deal.entityId));
  expect(page.result[0]).toMatchObject({
    title: full[0]!.title,
    stageId: stage!.id,
    outcome: "open",
    amount: "1000.0000",
    currency: "USD",
  });
  // App check and page; before, also the company check.
  expect(page.statements).toBeLessThanOrEqual(2);
  await readBaseline("deal list, 20 deals", () => a.crm.dealListPage({ limit: 100 }), page.result);
  // 9,991 bytes before, 3,971 after, for these 20 deals.
  expect(bytes(page.result)).toBeLessThan(bytes(full) * 0.5);
});
