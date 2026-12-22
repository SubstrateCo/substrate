import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { describe, expect, test } from "bun:test";

const f = setupDatabase();
describe("connected contacts", () => {
  test("company timelines combine linked and participant interactions", async () => {
    const a = f.forActor(f.alice);
    const account = await a.companies.createCompany({ name: "Customer" });
    const contact = await a.contacts.create({ displayName: "Buyer" });
    await a.contacts.setAffiliation({
      contactEntityId: contact.entityId,
      companyEntityId: account.entityId,
      title: "Buyer",
      isPrimary: true,
    });
    const interaction = await a.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "call",
      occurredAt: new Date(),
      summary: "Call",
    });
    await a.links.create({ entityId: interaction.entityId, otherEntityId: account.entityId });
    expect(await a.contactRecords.timeline(account.entityId)).toHaveLength(1);
    expect(await a.contactRecords.timeline(account.entityId, { mode: "linked" })).toHaveLength(1);
    const structuralOnly = await a.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "note",
      occurredAt: new Date(),
      summary: "Structural only",
    });
    const advisor = await a.contacts.create({ displayName: "Advisor" });
    const linkedOnly = await a.contactInteractions.createInteraction({
      participants: [advisor.entityId],
      kind: "note",
      occurredAt: new Date(),
      summary: "Linked only",
    });
    await a.links.create({ entityId: account.entityId, otherEntityId: linkedOnly.entityId });
    expect(
      (await a.contactRecords.timeline(account.entityId)).map((row) => row.entityId).sort(),
    ).toEqual([interaction.entityId, structuralOnly.entityId, linkedOnly.entityId].sort());
    expect(
      (await a.contactRecords.timeline(account.entityId, { mode: "linked" }))
        .map((row) => row.entityId)
        .sort(),
    ).toEqual([interaction.entityId, linkedOnly.entityId].sort());
    expect(
      (await f.forActor(f.bob).contactRecords.timeline(account.entityId))
        .map((row) => row.entityId)
        .sort(),
    ).toEqual([interaction.entityId, structuralOnly.entityId, linkedOnly.entityId].sort());
  });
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
  test("archive preserves history and blocks new routine relationships until restored", async () => {
    const a = f.forActor(f.alice);
    const contact = await a.contacts.create({ displayName: "Customer" });
    const interaction = await a.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "call",
      summary: "Called",
      occurredAt: new Date(),
    });
    await a.contacts.archive(contact.entityId, true);
    expect(await a.contacts.listContacts()).toEqual([]);
    expect((await a.contactInteractions.get(interaction.entityId)).summary).toBe("Called");
    expect(
      await rejection(
        a.contactInteractions.createInteraction({
          participants: [contact.entityId],
          kind: "call",
          summary: "New",
          occurredAt: new Date(),
        }),
      ),
    ).toMatchObject({ name: "ValidationError" });
    await a.contacts.archive(contact.entityId, false);
    expect(await a.contacts.listContacts()).toHaveLength(1);
  });
});
