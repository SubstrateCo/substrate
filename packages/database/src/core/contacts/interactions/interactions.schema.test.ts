import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { entities } from "../../entities/schema";
import { workspaceContacts } from "../workspace";
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { contactInteractions, interactionParticipants } = workspaceContacts(f.orgA);

describe("contact interaction constraints", () => {
  test("rejects mismatched organizations and actors", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const entry = await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "note",
      occurredAt: new Date(),
      summary: "Note",
    });
    const where = eq(contactInteractions.entityId, entry.entityId);
    expect(
      await rejection(
        f.db.update(contactInteractions).set({ organizationId: f.orgB }).where(where),
      ),
    ).toMatchObject({ cause: { code: "23514" } });
    expect(
      await rejection(
        f.db.update(contactInteractions).set({ createdByActorEntityId: f.outsider }).where(where),
      ),
    ).toMatchObject({ cause: { code: "23503" } });
  });

  test("a participant is a contact of the interaction's organization, listed once", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const foreign = await f.forActor(f.outsider, f.orgB).contacts.create({ displayName: "Other" });
    const entry = await repo.contactInteractions.createInteraction({
      participants: [contact.entityId, contact.entityId],
      kind: "note",
      occurredAt: new Date(),
      summary: "Note",
    });
    expect(entry.participants.map((row) => row.contactEntityId)).toEqual([contact.entityId]);
    const participant = {
      organizationId: f.orgA,
      interactionEntityId: entry.entityId,
      occurredAt: new Date(),
    };
    expect(
      await rejection(
        f.db
          .insert(interactionParticipants)
          .values({ ...participant, contactEntityId: foreign.entityId }),
      ),
    ).toMatchObject({ cause: { code: "23503" } });
    expect(
      await rejection(
        f.db
          .insert(interactionParticipants)
          .values({ ...participant, contactEntityId: contact.entityId }),
      ),
    ).toMatchObject({ cause: { code: "23505" } });
  });

  test("an interaction is its own access container", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const entry = await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "note",
      occurredAt: new Date(),
      summary: "Note",
    });
    const [entity] = await f.db
      .select({ accessEntityId: entities.accessEntityId })
      .from(entities)
      .where(eq(entities.entityId, entry.entityId));
    expect(entity).toEqual({ accessEntityId: entry.entityId });
  });

  test("requires valid times, summaries, and entity type", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Jane" });
    const entry = await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "note",
      occurredAt: new Date("2026-01-02"),
      summary: "Note",
    });
    for (const change of [
      { summary: "  " },
      { endedAt: new Date("2026-01-01") },
      { entityType: "contact" as const },
    ]) {
      const error = await rejection(
        f.db
          .update(contactInteractions)
          .set(change)
          .where(eq(contactInteractions.entityId, entry.entityId)),
      );
      expect(error).toMatchObject({ cause: { code: "23514" } });
    }
  });
});
