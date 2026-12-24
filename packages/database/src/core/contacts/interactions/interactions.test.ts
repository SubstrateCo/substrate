import { AccessDeniedError, ConflictError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { entities } from "../../entities/schema";
import { RepositoryContext } from "../../repository-context";
import { requireInteraction } from "../access";
import { workspaceContacts } from "../workspace";
import { contactInteractionRepository } from "./interactions.repository";
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { contactInteractions } = workspaceContacts(f.orgA);

describe("contact interactions", () => {
  test("detail and both timelines retain the same native values through shared projections", async () => {
    const member = f.forActor(f.bob);
    const contact = await member.contacts.create({ displayName: "Jane" });
    const occurredAt = new Date("2026-11-10T10:00:00Z");
    const endedAt = new Date("2026-11-10T10:30:00Z");
    const created = await member.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "meeting",
      occurredAt,
      endedAt,
      summary: "Discussed the proposal",
    });
    const repo = contactInteractionRepository(
      new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
    );
    const expected: typeof contactInteractions.$inferSelect = {
      entityId: created.entityId,
      organizationId: f.orgA,
      entityType: "contact_interaction",
      kind: "meeting",
      occurredAt,
      endedAt,
      summary: "Discussed the proposal",
      origin: "manual",
      sourceKey: null,
      createdByActorEntityId: f.bob,
    };
    expect(await repo.get(created.entityId)).toEqual(expected);
    expect(await repo.listForContact(contact.entityId)).toEqual([expected]);
    const period = {
      organizationId: f.orgA,
      from: "2026-11-01T00:00:00.000Z",
      until: "2026-12-01T00:00:00.000Z",
      timeZone: "UTC",
    };
    expect((await repo.workspaceTimeline(period)).items).toEqual([expected]);
    expect((await repo.workspaceActivity(period)).summary).toEqual({
      total: 1,
      contacts: 1,
      meetingsAndCalls: 1,
      recordedMinutes: 30,
      published: 0,
    });
  });

  test("shares an interaction with every member, and keeps it when a participant is deleted", async () => {
    const repo = f.forActor(f.bob);
    const admin = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const interaction = await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "call",
      occurredAt: new Date(),
      summary: "Discussed the proposal",
    });
    expect(await repo.contactInteractions.listForContact(contact.entityId)).toHaveLength(1);
    expect(
      (await admin.contactInteractions.listForContact(contact.entityId)).map((row) => row.entityId),
    ).toEqual([interaction.entityId]);
    await admin.contactInteractions.updateInteraction(interaction.entityId, { summary: "Edited" });
    await rejection(f.forActor(f.outsider, f.orgB).contactInteractions.get(interaction.entityId));
    await rejection(repo.entities.softDelete(contact.entityId));
    await admin.entities.softDelete(contact.entityId);
    expect((await repo.contactInteractions.get(interaction.entityId)).summary).toBe("Edited");
    await rejection(repo.contactInteractions.listForContact(contact.entityId));
  });

  test("one interaction with several contacts shows once in each contact's timeline", async () => {
    const repo = f.forActor(f.alice);
    const [ada, bo] = [
      await repo.contacts.create({ displayName: "Ada" }),
      await repo.contacts.create({ displayName: "Bo" }),
    ];
    const meeting = await repo.contactInteractions.createInteraction({
      participants: [ada.entityId, bo.entityId, ada.entityId],
      kind: "meeting",
      occurredAt: new Date("2026-11-10T10:00:00Z"),
      summary: "Kickoff",
    });
    const call = await repo.contactInteractions.createInteraction({
      participants: [ada.entityId],
      kind: "call",
      occurredAt: new Date("2026-11-11T10:00:00Z"),
      summary: "Follow-up",
    });
    expect(meeting.participants.map((row) => row.name)).toEqual(["Ada", "Bo"]);
    expect(
      (await repo.contactInteractions.listForContact(ada.entityId)).map((row) => row.entityId),
    ).toEqual([call.entityId, meeting.entityId]);
    expect(
      (await repo.contactInteractions.listForContact(bo.entityId)).map((row) => row.entityId),
    ).toEqual([meeting.entityId]);
    await repo.contactInteractions.updateInteraction(meeting.entityId, {
      occurredAt: new Date("2026-11-12T10:00:00Z"),
    });
    expect(
      (await repo.contactInteractions.listForContact(ada.entityId)).map((row) => row.entityId),
    ).toEqual([meeting.entityId, call.entityId]);
    expect(
      (await repo.contactInteractions.listForContact(bo.entityId)).map((row) => [
        row.entityId,
        row.occurredAt,
      ]),
    ).toEqual([[meeting.entityId, new Date("2026-11-12T10:00:00Z")]]);
  });

  test("a contact of another organization cannot take part", async () => {
    const repo = f.forActor(f.alice);
    const own = await repo.contacts.create({ displayName: "Ada" });
    const foreign = await f.forActor(f.outsider, f.orgB).contacts.create({ displayName: "Eve" });
    expect(
      await rejection(
        repo.contactInteractions.createInteraction({
          participants: [own.entityId, foreign.entityId],
          kind: "call",
          occurredAt: new Date(),
          summary: "Call",
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await repo.contactInteractions.listForContact(own.entityId)).toEqual([]);
  });

  test("rejects invalid times and rolls back interaction entities", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const before = await f.db
      .select()
      .from(entities)
      .where(eq(entities.entityType, "contact_interaction"));
    await rejection(
      repo.contactInteractions.createInteraction({
        participants: [contact.entityId],
        kind: "meeting",
        occurredAt: new Date("2026-01-02"),
        endedAt: new Date("2026-01-01"),
        summary: "Invalid",
      }),
    );
    expect(
      await f.db.select().from(entities).where(eq(entities.entityType, "contact_interaction")),
    ).toHaveLength(before.length);
  });

  test("an edit after a deletion is denied, and concurrent deletions delete once", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const interaction = await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "call",
      occurredAt: new Date(),
      summary: "Before",
    });
    const checked = await requireInteraction(
      new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
      interaction.entityId,
    );
    const deletions = await Promise.allSettled([
      repo.contactInteractions.softDelete(interaction.entityId),
      repo.contactInteractions.softDelete(interaction.entityId),
    ]);
    expect(deletions.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of deletions)
      if (result.status === "rejected")
        expect(
          result.reason instanceof AccessDeniedError || result.reason instanceof ConflictError,
        ).toBe(true);
    expect(
      await rejection(
        repo.contactInteractions.update(interaction.entityId, { summary: "After" }, checked),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    const [stored] = await f.db
      .select({ summary: contactInteractions.summary })
      .from(contactInteractions)
      .where(eq(contactInteractions.entityId, interaction.entityId));
    expect(stored!.summary).toBe("Before");
  });

  test("paginates equal timestamps without duplicates and rolls back with its caller", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const input = {
      participants: [contact.entityId],
      kind: "call" as const,
      occurredAt: new Date(),
      summary: "Call",
    };
    await repo.contactInteractions.createInteraction(input);
    await repo.contactInteractions.createInteraction(input);
    const first = await repo.contactInteractions.listForContact(contact.entityId, { limit: 1 });
    const next = await repo.contactInteractions.listForContact(contact.entityId, {
      limit: 1,
      before: { occurredAt: first[0]!.occurredAt, entityId: first[0]!.entityId },
    });
    expect(next).toHaveLength(1);
    expect(next[0]!.entityId).not.toBe(first[0]!.entityId);
    await rejection(
      repo.transaction(async (tx) => {
        await tx.contactInteractions.createInteraction(input);
        throw new Error("rollback");
      }),
    );
    expect(await repo.contactInteractions.listForContact(contact.entityId)).toHaveLength(2);
  });
});
