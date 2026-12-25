import { workspaceContacts } from "../../../core/contacts/workspace";
import { RepositoryContext } from "../../../core/repository-context";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { rejection } from "../../../testing/rejection";
import { messagingMessages } from "../../messaging/schema";
import { messageEntityReferences } from "../schema";
import { publishInteraction } from "./interaction-publication";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { contactInteractions } = workspaceContacts(f.orgA);

for (const publisher of ["alice", "bob"] as const) {
  test(`competing publication by ${publisher} returns the same interaction`, async () => {
    const { repos, reply, chat, conversation } = await contextConversation(f);
    await chat.addMembers(conversation.id, ["bob@example.com"]);
    const contact = await repos.contacts.create({ displayName: "Customer" });
    const input = {
      participants: [contact.entityId],
      kind: "message" as const,
      summary: "Approved summary",
      occurredAt: "2026-11-12T12:00:00.000Z",
      messageId: reply.id,
      consentToContactAudience: true as const,
    };
    const inserted = Promise.withResolvers<{ pid: number; entityId: string }>();
    const release = Promise.withResolvers<void>();
    const first = f.db.transaction(async (tx) => {
      const result = await publishInteraction(
        new RepositoryContext(tx, {
          organizationId: f.orgA,
          actorEntityId: f.alice,
          userId: "alice",
        }),
        input,
      );
      inserted.resolve({ pid: await backendOf(tx), entityId: result.entityId });
      await release.promise;
    });
    const { pid, entityId } = await inserted.promise;
    const competing = publishInteraction(
      new RepositoryContext(f.db, {
        organizationId: f.orgA,
        actorEntityId: publisher === "alice" ? f.alice : f.bob,
        userId: publisher,
      }),
      input,
    );
    try {
      await untilBlockedBy(pid, competing);
    } finally {
      release.resolve();
    }
    await first;
    expect((await competing).entityId).toBe(entityId);
    expect(await f.db.select().from(contactInteractions)).toHaveLength(1);
  });
}
test("publication is consented, idempotent, organization-visible, and cannot revive a deletion", async () => {
  const { repos, reply } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  const alice = await f.forSession("alice");
  const input = {
    participants: [contact.entityId],
    kind: "message" as const,
    summary: "Approved summary",
    occurredAt: "2026-11-12T12:00:00.000Z",
    messageId: reply.id,
    consentToContactAudience: true as const,
  };
  const first = await alice.contactInteractions.publishInteraction(input);
  const second = await alice.contactInteractions.publishInteraction(input);
  expect(first.result.entityId).toBe(second.result.entityId);
  expect(await f.db.select().from(contactInteractions)).toHaveLength(1);
  expect(
    await f.db
      .select({ purpose: messageEntityReferences.purpose })
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.entityId, first.result.entityId)),
  ).toEqual([{ purpose: "source" }]);
  const visible = await f.forActor(f.bob).contactInteractions.get(first.result.entityId);
  expect(visible.summary).toBe("Approved summary");
  expect(visible).not.toHaveProperty("messageId");
  await rejection(f.forActor(f.outsider, f.orgB).contactInteractions.get(first.result.entityId));
  await repos.contactInteractions.update(first.result.entityId, { summary: "Later correction" });
  expect(
    await rejection(repos.contactInteractions.update(first.result.entityId, { kind: "call" })),
  ).toMatchObject({ name: "ValidationError" });
  expect((await repos.contactInteractions.get(first.result.entityId)).kind).toBe("message");
  const replay = await alice.contactInteractions.publishInteraction({
    ...input,
    summary: "Changed replay",
  });
  expect(replay.result).toMatchObject({
    entityId: first.result.entityId,
    summary: "Later correction",
  });
  await repos.contactInteractions.softDelete(first.result.entityId);
  expect(await rejection(alice.contactInteractions.publishInteraction(input))).toMatchObject({
    name: "AccessDeniedError",
  });
  await f.db.delete(messagingMessages).where(eq(messagingMessages.id, reply.id));
  expect(await rejection(alice.contactInteractions.publishInteraction(input))).toMatchObject({
    name: "AccessDeniedError",
  });
});

test("publication requires source access even when the published interaction is visible", async () => {
  const { repos, reply } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  const bob = await f.forSession("bob");
  const input = {
    participants: [contact.entityId],
    kind: "message" as const,
    summary: "Approved",
    occurredAt: "2026-11-12T12:00:00.000Z",
    messageId: reply.id,
    consentToContactAudience: true as const,
  };
  expect(await rejection(bob.contactInteractions.publishInteraction(input))).toMatchObject({
    name: "AccessDeniedError",
  });
  expect(await f.db.select().from(contactInteractions)).toEqual([]);
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  const alice = await f.forSession("alice");
  const published = await alice.contactInteractions.publishInteraction(input);
  expect(await bob.contactInteractions.get(published.result.entityId)).toMatchObject({
    summary: input.summary,
  });
  expect(
    await rejection(bob.contactInteractions.publishInteraction({ ...input, summary: "Changed" })),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect(
    await f.db.select({ summary: contactInteractions.summary }).from(contactInteractions),
  ).toEqual([{ summary: input.summary }]);
});
