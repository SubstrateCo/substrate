import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { describe, expect, test } from "bun:test";

const f = setupDatabase();
describe("connected contacts", () => {
  test("companies are shared with every member like contacts", async () => {
    const a = f.forActor(f.alice);
    const b = f.forActor(f.bob);
    const account = await a.companies.createCompany({ name: "Customer" });
    const contact = await a.contacts.create({ displayName: "Buyer" });
    await a.contacts.setAffiliation({
      contactEntityId: contact.entityId,
      companyEntityId: account.entityId,
      title: "Buyer",
      isPrimary: true,
    });
    const seen = await b.companies.getCompany(account.entityId);
    expect(seen).toMatchObject({
      level: "edit",
      contacts: [{ contact: { entityId: contact.entityId } }],
    });
    expect((await b.companies.updateCompany(account.entityId, { name: "Renamed" })).name).toBe(
      "Renamed",
    );
    expect(
      await rejection(f.forActor(f.outsider, f.orgB).companies.getCompany(account.entityId)),
    ).toMatchObject({ name: "AccessDeniedError" });
  });
  test("archive hides a contact from active lists until restored", async () => {
    const a = f.forActor(f.alice);
    const contact = await a.contacts.create({ displayName: "Customer" });
    await a.contacts.archive(contact.entityId, true);
    expect(await a.contacts.listContacts()).toEqual([]);
    await a.contacts.archive(contact.entityId, false);
    expect(await a.contacts.listContacts()).toHaveLength(1);
  });
});
