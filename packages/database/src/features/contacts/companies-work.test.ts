import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { mcpCompanyTools } from "../mcp/contacts/companies";
import { companiesRepository } from "./companies";
import { queryCompanyObjects } from "./company-objects";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("MCP company patches read scalars once and never hydrate related collections", async () => {
  const owner = f.forActor(f.alice);
  const company = await owner.companies.createCompany({
    name: "Customer",
    website: "https://customer.example",
    domain: "customer.example",
    summary: "Keep the owner context.",
  });
  const contact = await owner.contacts.createContact({ displayName: "Buyer" });
  await owner.contacts.setAffiliation({
    contactEntityId: contact.entityId,
    companyEntityId: company.entityId,
    title: "Buyer",
    isPrimary: true,
  });
  const [stage] = await owner.crm.ensurePipeline();
  await owner.crm.createDeal({
    title: "Renewal",
    stageId: stage!.id,
    companyEntityId: company.entityId,
  });
  const tracked = recordQueries();
  const context = new RepositoryContext(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const tools = mcpCompanyTools(context, { userId: "alice", organizationId: f.orgA });
  const saved = await tools.update({
    entityId: company.entityId,
    requestId: crypto.randomUUID(),
    name: " Renamed ",
  });
  expect(saved.record).toEqual({ ...company, name: "Renamed" });
  expect(tracked.queries.filter((query) => selectsFrom(query, "companies"))).toHaveLength(1);
  for (const table of ["contact_affiliations", "crm_deals"])
    expect(tracked.queries.filter((query) => selectsFrom(query, table))).toEqual([]);
  expect((await owner.activity.list(company.entityId)).items[0]).toMatchObject({
    action: "updated",
    changedFields: ["name"],
  });
  tracked.queries.length = 0;
  expect(
    await tools.update({ entityId: company.entityId, requestId: crypto.randomUUID() }),
  ).toEqual(saved);
  expect(tracked.queries.filter((query) => /^update /i.test(query))).toEqual([]);
});

test("partial company patches distinguish omission, undefined, null and invalid values", async () => {
  const owner = f.forActor(f.alice);
  const company = await owner.companies.createCompany({
    name: "Customer",
    website: "https://customer.example",
    domain: "customer.example",
    summary: "Keep this.",
  });
  expect(
    await owner.companies.updateCompany(company.entityId, {
      website: null,
      domain: undefined,
      summary: "",
    }),
  ).toEqual({ ...company, website: null, summary: "" });
  for (const input of [{ name: " " }, { website: "not a URL" }])
    expect(await rejection(owner.companies.updateCompany(company.entityId, input))).toMatchObject({
      name: "ValidationError",
    });
  expect(
    await rejection(
      f.forActor(f.outsider, f.orgB).companies.updateCompany(company.entityId, { name: "Denied" }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  const before = (await owner.companies.getCompany(company.entityId)).company;
  const activity = await owner.activity.list(company.entityId);
  expect(
    await rejection(
      new RepositoryContext(f.db, {
        organizationId: f.orgA,
        actorEntityId: f.alice,
      }).transaction(async (ctx) => {
        await companiesRepository(ctx).updateCompany(company.entityId, { name: "Rollback" });
        throw new Error("abort");
      }),
    ),
  ).toMatchObject({ message: "abort" });
  expect((await owner.companies.getCompany(company.entityId)).company).toEqual(before);
  expect(await owner.activity.list(company.entityId)).toEqual(activity);
  await owner.companies.archiveCompany(company.entityId, true);
  expect(
    await rejection(owner.companies.updateCompany(company.entityId, { summary: "Denied" })),
  ).toMatchObject({ name: "ValidationError" });
});

test("company scalar pages share scope and cursors without changing archive defaults", async () => {
  const owner = f.forActor(f.alice);
  const made = [];
  for (const name of ["Alpha", "Beta", "Gamma", "Delta"])
    made.push(await owner.companies.createCompany({ name, domain: `${name.toLowerCase()}.test` }));
  await owner.companies.archiveCompany(made[0]!.entityId, true);
  await f.forActor(f.outsider, f.orgB).companies.createCompany({ name: "Foreign" });
  const all = await owner.companies.listCompanies({ archived: "all" });
  expect(all).toHaveLength(4);
  const picker = await owner.companies.companyListPage({ archived: "all", limit: 2 });
  expect(picker.map((row) => row.entityId)).toEqual(all.slice(0, 2).map((row) => row.entityId));
  const next = await owner.companies.companyListPage({
    archived: "all",
    afterEntityId: picker.at(-1)!.entityId,
    limit: 2,
  });
  expect(next.map((row) => row.entityId)).toEqual(all.slice(2).map((row) => row.entityId));
  expect((await owner.companies.companyListPage()).map((row) => row.entityId)).toEqual(
    all.filter((row) => !row.archivedAt).map((row) => row.entityId),
  );
  const context = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const input = { expectedSchemaVersion: 0, fieldIds: ["name", "domain"], limit: 2 };
  const first = await queryCompanyObjects(context, input);
  expect(first.records.map((row) => row.entityId)).toEqual(picker.map((row) => row.entityId));
  const last = await queryCompanyObjects(context, {
    ...input,
    afterEntityId: first.afterEntityId!,
  });
  expect(last.records.map((row) => row.entityId)).toEqual(next.map((row) => row.entityId));
  expect(last.afterEntityId).toBeNull();
  expect(await owner.companies.companyListPage({ search: "gam" })).toEqual([
    { entityId: made[2]!.entityId, name: "Gamma", domain: "gamma.test", archivedAt: null },
  ]);
});
