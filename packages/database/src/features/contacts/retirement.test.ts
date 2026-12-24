import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../core/repository-context";
import { workspaceContext } from "../../core/session/workspace";
import { ConflictError, ValidationError } from "../../errors";
import { ownerAgentWork } from "../../testing/agent-work/agent-work";
import { executionFixture } from "../../testing/agent-work/execution";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { interactionProfileDetail } from "../context/interactions/interaction-records";
import { externalAssistant } from "../external-assistants/inbox/test-support";
import { proposeExternalCall } from "../external-assistants/requests/requests";
import { changeObjectFieldAvailability } from "../objects/field-availability";
import { queryCompanyObjects } from "./company-objects";
import { expect, test } from "bun:test";

const f = setupDatabase();
const ctx = () => new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
const change = (
  objectKey: ChangeObjectFieldAvailability["objectKey"],
  fieldId: string,
  expectedSchemaVersion = 0,
  action: ChangeObjectFieldAvailability["action"] = "retire",
) => changeObjectFieldAvailability(ctx(), { objectKey, fieldId, expectedSchemaVersion, action });

test("retired notes stay out of profiles, company contacts and search until restored", async () => {
  await f.verifyEmails();
  const { contacts, companies } = f.forActor(f.alice);
  const { entityId } = await contacts.createContact({ displayName: "Buyer", notes: "zincproof" });
  const company = await companies.createCompany({ name: "Client" });
  await contacts.setAffiliation({
    contactEntityId: entityId,
    companyEntityId: company.entityId,
    title: "Buyer",
    isPrimary: true,
  });
  const search = () => f.context().search({ query: "zincproof", kind: "contact" });
  expect(await search()).toHaveLength(1);
  await change("contact", "notes");
  const other = f.forActor(f.outsider, f.orgB).contacts;
  const foreign = await other.createContact({ displayName: "Other", notes: "still active" });
  expect((await other.get(foreign.entityId)).notes).toBe("still active");
  expect(await search()).toEqual([]);
  expect((await contacts.getContact(entityId)).profile.notes).toBeNull();
  expect((await contacts.contactListPage())[0]!.contact.notes).toBeNull();
  expect((await contacts.listContacts())[0]!.contact.notes).toBeNull();
  expect((await companies.getCompany(company.entityId)).contacts[0]!.contact.notes).toBeNull();
  expect((await interactionProfileDetail(ctx(), entityId, "person")).summary).toBeNull();
  expect(await rejection(contacts.updateContact(entityId, { notes: null }))).toBeInstanceOf(
    ConflictError,
  );
  expect(await rejection(contacts.create({ displayName: "New", notes: "blocked" }))).toBeInstanceOf(
    ConflictError,
  );
  expect(await contacts.updateContact(entityId, { nickname: "B" })).toMatchObject({ notes: null });
  await change("contact", "notes", 1, "restore");
  expect(await contacts.get(entityId)).toMatchObject({ notes: "zincproof", nickname: "B" });
});

test("company retirement hides each field independently and preserves values through edits", async () => {
  await f.verifyEmails();
  const { companies, contacts } = f.forActor(f.alice);
  const fields = { domain: "zircon.test", website: "https://cobalt.test", summary: "palladium" };
  const company = await companies.createCompany({ name: "Client", ...fields });
  const { entityId } = await contacts.createContact({ displayName: "Buyer" });
  await contacts.setAffiliation({
    contactEntityId: entityId,
    companyEntityId: company.entityId,
    title: "Buyer",
    isPrimary: true,
  });
  let version = 0;
  for (const [fieldId, query] of [
    ["domain", "zircon"],
    ["website", "cobalt"],
    ["summary", "palladium"],
  ] as const) {
    const search = () => f.context().search({ query, kind: "company" });
    expect(await search()).toHaveLength(1);
    await change("company", fieldId, version++);
    expect(await search()).toEqual([]);
    const patch = { [fieldId]: fields[fieldId] };
    expect(await rejection(companies.updateCompany(company.entityId, patch))).toBeInstanceOf(
      ConflictError,
    );
    expect(await rejection(companies.createCompany({ name: "Denied", ...patch }))).toBeInstanceOf(
      ConflictError,
    );
    expect(
      await rejection(
        queryCompanyObjects(ctx(), {
          expectedSchemaVersion: version,
          fieldIds: ["name"],
          filters: [{ fieldId, operator: "eq", value: fields[fieldId] }],
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  }
  const masked = { ...company, website: null, domain: null, summary: "" };
  expect(await f.forActor(f.alice).contactRecords.requireExportAccess("companies")).toEqual([
    "domain",
    "website",
    "summary",
  ]);
  expect(await companies.listCompanies()).toEqual([masked]);
  expect((await companies.companyListPage())[0]!.domain).toBeNull();
  expect((await contacts.getContact(entityId)).affiliations[0]!.company).toEqual(masked);
  expect((await interactionProfileDetail(ctx(), company.entityId, "company")).summary).toBe("");
  expect(await companies.updateCompany(company.entityId, { name: "New" })).toEqual({
    ...masked,
    name: "New",
  });
  await companies.createCompany({ name: "Allowed" });
  for (const id of Object.keys(fields)) await change("company", id, version++, "restore");
  expect((await companies.getCompany(company.entityId)).company).toEqual({
    ...company,
    name: "New",
  });
});

test("MCP checks current availability on reads, writes and receipt replay", async () => {
  const { call } = await executionFixture(f).fixture();
  const create = {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "Buyer", notes: "old" }],
  };
  const { recordId } = (await call("create_contacts", create)).records[0]!;
  await change("contact", "notes");
  expect(await rejection(call("create_contacts", create))).toBeInstanceOf(ConflictError);
  expect((await call("list_contacts", {})).items[0]!.contact.notes).toBeNull();
  expect(
    await rejection(
      call("update_contacts", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId, changes: { notes: "blocked" } }],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  const createCompany = {
    requestId: crypto.randomUUID(),
    records: [{ name: "Client", website: "https://cobalt.test" }],
  };
  await call("create_companies", createCompany);
  await change("company", "website");
  expect(await rejection(call("create_companies", createCompany))).toBeInstanceOf(ConflictError);
  expect((await call("list_companies", {})).items[0]!.website).toBeNull();
  await call("create_companies", {
    requestId: crypto.randomUUID(),
    records: [{ name: "Allowed" }],
  });
  expect(
    await rejection(
      call("create_companies", {
        requestId: crypto.randomUUID(),
        records: [{ name: "Denied", website: null }],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("approval cannot apply a company field retired after the proposal", async () => {
  const { identity } = await externalAssistant(f);
  const { companies } = f.forActor(f.alice);
  const company = await companies.createCompany({ name: "Buyer", domain: "before.test" });
  const { context } = await workspaceContext(f.db, identity);
  const propose = () =>
    context.transaction((tx) =>
      proposeExternalCall(
        tx,
        identity,
        identity,
        {
          tool: "update_companies",
          input: { updates: [{ recordId: company.entityId, changes: { domain: "after.test" } }] },
        },
        undefined,
      ),
    );
  const requestId = await propose();
  await change("company", "domain");
  const work = await ownerAgentWork(f.db, { userId: "alice", organizationId: f.orgA });
  expect((await work.approveProposal(requestId)).result.status).toBe("failed");
  await change("company", "domain", 1, "restore");
  expect((await companies.getCompany(company.entityId)).company.domain).toBe("before.test");
  expect((await work.approveProposal(await propose())).result.status).toBe("executed");
  expect((await companies.getCompany(company.entityId)).company.domain).toBe("after.test");
});
