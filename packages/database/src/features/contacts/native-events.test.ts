import { RepositoryContext } from "../../core/repository-context";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { expect, test } from "bun:test";

const f = setupDatabase();

for (const method of ["update", "updateContact"] as const)
  test(`contacts.${method} delivers one value-conditioned event without exposing the private patch`, async () => {
    const x = await subscriptionFixture(f);
    const contact = await x.alice.contacts.createContact({
      displayName: "Buyer",
      givenName: "Ada",
      notes: "Original",
    });
    const subscription = await x.subscribe({
      scope: "record",
      recordId: contact.entityId,
      groups: ["content"],
      instructions: "Report cleared notes.",
    });
    await bindObjectFields(
      new RepositoryContext(f.db, {
        organizationId: f.orgA,
        actorEntityId: f.alice,
        userId: "alice",
      }),
      subscription.id,
      {
        definitionId: "contact",
        expectedRevision: 0,
        fields: [{ id: "notes", type: "text" }],
        conditions: [{ fieldId: "notes", operator: "equals", value: null }],
      },
    );
    await x.alice.contacts[method](contact.entityId, { displayName: " Buyer " });
    expect(await x.items()).toEqual([]);
    const updated = await x.alice.contacts[method](contact.entityId, { notes: null });
    expect(updated).toEqual({ ...contact, notes: null });
    expect(updated).toMatchObject({ notes: null, givenName: "Ada" });
    expect(await x.items()).toHaveLength(1);
    await x.alice.contacts[method](contact.entityId, { notes: null });
    const activity = await x.alice.activity.list(contact.entityId);
    expect(activity.items.map(({ action }) => action)).toEqual(["updated", "created"]);
    expect(activity.items[0]).toMatchObject({ changedFields: ["notes"] });
    expect(activity.items[0]).not.toHaveProperty("changes");
    expect(activity.items[0]).not.toHaveProperty("objectChanges");
    expect(await x.items()).toHaveLength(1);
  });

test("application contacts do not expose the internal updateChanged writer", () => {
  expect(f.forActor(f.alice).contacts).not.toHaveProperty("updateChanged");
});
