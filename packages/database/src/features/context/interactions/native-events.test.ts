import { RepositoryContext } from "../../../core/repository-context";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { bindObjectFields } from "../../agent-work/subscriptions/object-bindings";
import { expect, test } from "bun:test";

const f = setupDatabase();

for (const method of ["update", "updateInteraction"] as const)
  test(`contactInteractions.${method} targets the interaction once and retains participant watch semantics`, async () => {
    const x = await subscriptionFixture(f);
    const contact = await x.alice.contacts.createContact({ displayName: "Buyer" });
    const interaction = await x.alice.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "call",
      summary: "Original",
      occurredAt: new Date("2026-12-01T12:00:00Z"),
    });
    const ordinary = await x.subscribe({
      scope: "type",
      recordTypes: ["contact_interaction"],
      groups: ["content"],
      instructions: "Keep historical interaction matching.",
    });
    const bound = await x.subscribe({
      scope: "record",
      recordId: interaction.entityId,
      groups: ["content"],
      instructions: "Report approved summary changes.",
    });
    await bindObjectFields(
      new RepositoryContext(f.db, {
        organizationId: f.orgA,
        actorEntityId: f.alice,
        userId: "alice",
      }),
      bound.id,
      {
        definitionId: "contact_interaction",
        expectedRevision: 0,
        fields: [{ id: "summary", type: "text" }],
        conditions: [{ fieldId: "summary", operator: "equals", value: "Corrected" }],
      },
    );
    const updated = await x.alice.contactInteractions[method](interaction.entityId, {
      summary: "  Corrected  ",
    });
    if (method === "update")
      expect(updated).toEqual(await x.alice.contactInteractions.get(interaction.entityId));
    else expect(updated).toEqual({ ...interaction, summary: "Corrected" });
    await x.alice.contactInteractions[method](interaction.entityId, {
      summary: "Corrected",
    });
    const items = await x.items();
    expect(items).toHaveLength(1);
    expect(items[0]!.sourceRef).toMatchObject({ subscriptionId: bound.id });
    expect((await x.reload(ordinary)).eventsMatched).toBe(0);
    const own = await x.alice.activity.list(interaction.entityId);
    expect(own.items.map(({ action }) => action)).toEqual(["updated", "created"]);
    expect(own.items[0]).not.toHaveProperty("changes");
    expect(own.items[0]).not.toHaveProperty("objectChanges");
    const participant = await x.alice.activity.list(contact.entityId);
    expect(participant.items.map(({ action }) => action)).toEqual([
      "interaction_updated",
      "interaction_created",
      "created",
    ]);
    expect(participant.items[0]).toMatchObject({
      relatedEntityId: interaction.entityId,
      changedFields: ["summary"],
    });
  });

test("the interaction update alias enforces merged time rules", async () => {
  const alice = f.forActor(f.alice);
  const contact = await alice.contacts.createContact({ displayName: "Buyer" });
  const interaction = await alice.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    summary: "Original",
    occurredAt: new Date("2026-12-01T12:00:00Z"),
    endedAt: new Date("2026-12-01T13:00:00Z"),
  });
  expect(
    await rejection(
      alice.contactInteractions.update(interaction.entityId, {
        endedAt: new Date("2026-12-01T11:00:00Z"),
      }),
    ),
  ).toMatchObject({ name: "ValidationError" });
  expect((await alice.contactInteractions.get(interaction.entityId)).endedAt).toEqual(
    interaction.endedAt,
  );
  expect((await alice.activity.list(interaction.entityId)).items).toHaveLength(1);
});
