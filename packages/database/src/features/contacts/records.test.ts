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
  for (const kind of ["company", "contact"] as const) {
    test(`${kind} archive rejects the wrong record type and rolls back with its caller`, async () => {
      const a = f.forActor(f.alice);
      const company = await a.companies.createCompany({ name: "Customer" });
      const contact = await a.contacts.createContact({ displayName: "Buyer" });
      const row = kind === "company" ? company : contact;
      const wrong = kind === "company" ? contact : company;
      const archive = (id: string) =>
        kind === "company" ? a.companies.archiveCompany(id, true) : a.contacts.archive(id, true);
      expect(await rejection(archive(wrong.entityId))).toMatchObject({
        name: "AccessDeniedError",
      });
      const events = await a.activity.list(row.entityId);
      expect(
        await rejection(
          a.transaction(async (tx) => {
            if (kind === "company") await tx.companies.archiveCompany(row.entityId, true);
            else await tx.contacts.archive(row.entityId, true);
            throw new Error("abort");
          }),
        ),
      ).toMatchObject({ message: "abort" });
      const stored =
        kind === "company"
          ? (await a.companies.getCompany(row.entityId)).company
          : await a.contacts.get(row.entityId);
      expect(stored.archivedAt).toBeNull();
      expect(await a.activity.list(row.entityId)).toEqual(events);
    });
  }
});
