import { RepositoryContext } from "../../core/repository-context";
import { ActorRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { changeObjectFieldAvailability } from "../objects/field-availability";
import { expect, test } from "bun:test";

const f = setupDatabase();

test.each(["contacts", "companies"] as const)(
  "%s name pagination keeps case-insensitive ties across page boundaries",
  async (kind) => {
    const repos = f.forActor(f.alice);
    const made = [];
    for (const name of ["Zulu", "Ada", "ada", "ADA", "Beta"]) {
      const row =
        kind === "contacts"
          ? await repos.contacts.createContact({ displayName: name })
          : await repos.companies.createCompany({ name });
      made.push({ id: row.entityId, name });
    }
    const page = async (afterEntityId?: string, sort?: "name") => {
      const options = { limit: 2, afterEntityId, sort };
      return kind === "contacts"
        ? (await repos.contacts.contactListPage(options)).map(({ contact }) => contact.entityId)
        : (await repos.companies.companyListPage(options)).map(({ entityId }) => entityId);
    };
    const expected = [
      ...made.flatMap(({ id, name }) => (name.toLowerCase() === "ada" ? [id] : [])).sort(),
      made.find(({ name }) => name === "Beta")!.id,
      made.find(({ name }) => name === "Zulu")!.id,
    ];
    const first = await page(undefined, "name");
    const second = await page(first.at(-1), "name");
    const third = await page(second.at(-1), "name");
    expect([...first, ...second, ...third]).toEqual(expected);
    expect(await page(third.at(-1), "name")).toEqual([]);
    expect(await page()).toEqual(
      made
        .map(({ id }) => id)
        .sort()
        .slice(0, 2),
    );
  },
);

test("directory searches existing identifiers and companies without changing name-only callers", async () => {
  const { contacts, companies } = f.forActor(f.alice);
  const person = await contacts.createContact({ displayName: "Buyer" });
  const company = await companies.createCompany({ name: "Acme", domain: "acme.example" });
  await contacts.addIdentifier(person.entityId, {
    type: "email",
    value: "buyer@example.test",
  });
  await contacts.addIdentifier(person.entityId, {
    type: "phone",
    value: "+14155552671",
  });
  await contacts.setAffiliation({
    contactEntityId: person.entityId,
    companyEntityId: company.entityId,
    title: "",
    isPrimary: true,
  });
  for (const search of ["BUYER", "example.test", "5552671", "ACME"]) {
    expect(
      (await contacts.contactListPage({ sort: "name", search })).map(
        ({ contact }) => contact.entityId,
      ),
    ).toEqual([person.entityId]);
  }
  expect(await contacts.listContacts({ search: "example.test" })).toEqual([]);
  expect(await companies.companyListPage({ sort: "name", search: "acme.example" })).toMatchObject([
    { entityId: company.entityId },
  ]);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  await changeObjectFieldAvailability(ctx, {
    objectKey: "company",
    fieldId: "domain",
    action: "retire",
    expectedSchemaVersion: 0,
  });
  expect(await companies.companyListPage({ sort: "name", search: "acme.example" })).toEqual([]);
  const other = f.forActor(f.outsider, f.orgB);
  expect(await other.contacts.contactListPage({ sort: "name", search: "example.test" })).toEqual(
    [],
  );
  expect(await other.companies.companyListPage({ sort: "name", search: "ACME" })).toEqual([]);
  await companies.archiveCompany(company.entityId, true);
  expect(await contacts.contactListPage({ sort: "name", search: "ACME" })).toEqual([]);
  const [row] = await contacts.contactListPage({ sort: "name" });
  expect(row?.contact.primaryCompanyName).toBeNull();
});

test("primary company labels use one page-bounded query, not a detail read per contact", async () => {
  const { contacts, companies } = f.forActor(f.alice);
  const company = await companies.createCompany({ name: "Primary" });
  const secondary = await companies.createCompany({ name: "Secondary" });
  const ids: string[] = [];
  for (let index = 0; index < 5; index++) {
    const person = await contacts.createContact({ displayName: `Person ${index}` });
    ids.push(person.entityId);
    for (const [account, isPrimary] of [
      [company, true],
      [secondary, false],
    ] as const) {
      await contacts.setAffiliation({
        contactEntityId: person.entityId,
        companyEntityId: account.entityId,
        title: "",
        isPrimary,
      });
    }
  }
  const recorded = recordQueries();
  const reader = new ActorRepositories(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  }).contacts;
  const page = await reader.contactListPage({ sort: "name", limit: 2 });
  expect(page.map(({ contact }) => [contact.displayName, contact.primaryCompanyName])).toEqual([
    ["Person 0", "Primary"],
    ["Person 1", "Primary"],
  ]);
  const indexes = recorded.queries.flatMap((query, index) =>
    selectsFrom(query, "contact_affiliations") ? [index] : [],
  );
  expect(indexes).toHaveLength(1);
  const params = recorded.parameters[indexes[0]!]!;
  for (const { contact } of page) expect(params).toContain(contact.entityId);
  for (const id of ids.slice(2)) expect(params).not.toContain(id);
  expect(recorded.queries.length).toBeLessThanOrEqual(2);
  expect(
    recorded.queries.filter((query) => selectsFrom(query, "contact_identifiers")),
  ).toHaveLength(0);
});
