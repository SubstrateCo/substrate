import { userAgents } from "../../../core/actors/user-agents.schema";
import { member } from "../../../core/organizations/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { insertAgentActor } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { rejection } from "../../../testing/rejection";
import { contextInteractionActions } from "./interaction-actions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

const call = (contactEntityId: string, summary: string) => ({
  participants: [contactEntityId],
  kind: "call" as const,
  summary,
  occurredAt: new Date(),
});

for (const competingChange of ["participants", "time"] as const) {
  test(`participant replacement conflicts with a competing ${competingChange} change`, async () => {
    const alice = f.forActor(f.alice);
    const contacts = await Promise.all(
      ["Original", "First", "Second"].map((displayName) =>
        alice.contacts.createContact({ displayName }),
      ),
    );
    const interaction = await alice.contactInteractions.createInteraction(
      call(contacts[0]!.entityId, "Original"),
    );
    const inserted = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const first = f.db.transaction(async (tx) => {
      await contextInteractionActions(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
      ).updateInteraction(interaction.entityId, { participants: [contacts[1]!.entityId] });
      inserted.resolve(await backendOf(tx));
      await release.promise;
    });
    const pid = await inserted.promise;
    const competing = rejection(
      competingChange === "participants"
        ? alice.contactInteractions.updateInteraction(interaction.entityId, {
            participants: [contacts[2]!.entityId],
          })
        : alice.contactInteractions.update(interaction.entityId, {
            occurredAt: new Date(interaction.occurredAt.getTime() + 60_000),
          }),
    );
    try {
      await untilBlockedBy(pid, competing);
    } finally {
      release.resolve();
    }
    await first;
    expect(await competing).toMatchObject({ name: "ConflictError" });
    expect(
      (await alice.contactInteractions.listInteractions(contacts[1]!.entityId)).map(
        (row) => row.entityId,
      ),
    ).toEqual([interaction.entityId]);
    expect(await alice.contactInteractions.listInteractions(contacts[2]!.entityId)).toEqual([]);
    expect((await alice.contactInteractions.get(interaction.entityId)).occurredAt).toEqual(
      interaction.occurredAt,
    );
  });
}

test("interaction writes hint the root record and its participants", async () => {
  const alice = f.forActor(f.alice);
  const contact = await alice.contacts.createContact({ displayName: "Customer" });
  const created = await alice.transaction((tx) =>
    tx.contactInteractions.createInteraction(call(contact.entityId, "Original")),
  );
  const entityId = created.result.entityId;
  const updated = await alice.transaction((tx) =>
    tx.contactInteractions.updateInteraction(entityId, { summary: "Corrected" }),
  );
  const deleted = await alice.transaction((tx) =>
    tx.contactInteractions.deleteInteraction(entityId),
  );
  for (const result of [created, updated, deleted])
    for (const id of [entityId, contact.entityId])
      expect(result.hints).toContainEqual(
        expect.objectContaining({
          domain: "records",
          entityId: id,
          entityType: id === entityId ? "contact_interaction" : "contact",
          aspects: ["detail", "activity", "related"],
        }),
      );
});

test("any member can correct an interaction, but only its author or an admin can delete it", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const contact = await alice.contacts.createContact({ displayName: "Customer" });
  const byAlice = await alice.contactInteractions.createInteraction(
    call(contact.entityId, "Incorrect: two hundred seats"),
  );
  const byBob = await bob.contactInteractions.createInteraction(
    call(contact.entityId, "Asked for a demo"),
  );
  expect(byAlice.canDelete).toBe(true);
  expect(byBob.canDelete).toBe(true);
  expect(
    (await bob.contactInteractions.listInteractions(contact.entityId)).map((row) => [
      row.entityId,
      row.canDelete,
    ]),
  ).toEqual(
    expect.arrayContaining([
      [byAlice.entityId, false],
      [byBob.entityId, true],
    ]),
  );

  await bob.contactInteractions.updateInteraction(byAlice.entityId, {
    summary: "Corrected: twenty seats",
  });
  expect(
    await rejection(bob.contactInteractions.deleteInteraction(byAlice.entityId)),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect((await bob.contactInteractions.get(byAlice.entityId)).summary).toBe(
    "Corrected: twenty seats",
  );

  await bob.contactInteractions.deleteInteraction(byBob.entityId);
  await alice.contactInteractions.deleteInteraction(byAlice.entityId);
  for (const id of [byAlice.entityId, byBob.entityId])
    expect(await rejection(alice.contactInteractions.get(id))).toMatchObject({
      name: "AccessDeniedError",
    });
});

test("an agent's interaction belongs to its owner for deletion", async () => {
  const [definition] = await f.db
    .insert(userAgents)
    .values({
      userId: "bob",
      organizationId: f.orgA,
      name: "Assistant",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  const agent = await insertAgentActor(f.db, {
    organizationId: f.orgA,
    userAgentId: definition!.id,
  });
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const contact = await f.forActor(f.alice).contacts.createContact({ displayName: "Customer" });
  const interaction = await f
    .forActor(agent.entityId)
    .contactInteractions.createInteraction(call(contact.entityId, "Agent call notes"));
  expect(
    await rejection(
      f.forActor(f.alice).contactInteractions.deleteInteraction(interaction.entityId),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  await f.forActor(f.bob).contactInteractions.deleteInteraction(interaction.entityId);
  expect(
    await rejection(f.forActor(f.bob).contactInteractions.get(interaction.entityId)),
  ).toMatchObject({ name: "AccessDeniedError" });
});

test("an archived contact cannot join an interaction, but its past interactions stay editable", async () => {
  const alice = f.forActor(f.alice);
  const former = await alice.contacts.createContact({ displayName: "Former customer" });
  const current = await alice.contacts.createContact({ displayName: "Current customer" });
  const interaction = await alice.contactInteractions.createInteraction(
    call(former.entityId, "Original notes"),
  );
  await alice.contacts.archive(former.entityId, true);
  expect(
    await rejection(
      alice.contactInteractions.createInteraction(call(former.entityId, "New notes")),
    ),
  ).toMatchObject({ name: "ValidationError" });
  await alice.contactInteractions.updateInteraction(interaction.entityId, { summary: "Changed" });
  expect((await alice.contactInteractions.get(interaction.entityId)).summary).toBe("Changed");
  // Replacing the participants keeps the archived one only if it stays in the list.
  const moved = await alice.contactInteractions.updateInteraction(interaction.entityId, {
    participants: [current.entityId],
  });
  expect(moved.participants.map((row) => row.contactEntityId)).toEqual([current.entityId]);
  expect(
    await rejection(
      alice.contactInteractions.updateInteraction(interaction.entityId, {
        participants: [current.entityId, former.entityId],
      }),
    ),
  ).toMatchObject({ name: "ValidationError" });
});
