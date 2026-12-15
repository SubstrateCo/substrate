import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { entityGrants, member } from "../../../schema";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messagingParticipants } from "../../messaging/schema";
import { messageEntityReferences } from "../schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("CRM discussions require both endpoints and hide restricted backlink metadata", async () => {
  const { repos, chat, conversation, reply } = await contextConversation(f);
  // A deal is shared through grants, unlike workspace-wide contacts and companies.
  const [stage] = await repos.crm.ensurePipeline();
  const buyer = await repos.contacts.create({ displayName: "Buyer" });
  const account = await repos.crm.createDeal({
    title: "Private customer",
    contactEntityIds: [buyer.entityId],
    stageId: stage!.id,
  });
  const before = await f.db.select().from(entityGrants);
  await f.context().attach(reply.id, account.entityId);
  expect((await f.context().messagePage([reply.id]))[0]!.links).toMatchObject([
    { entityId: account.entityId, entityType: "deal", title: "Private customer" },
  ]);
  expect((await f.context().related(account.entityId)).messages!.items).toMatchObject([
    { messageId: reply.id },
  ]);
  expect(await f.db.select().from(entityGrants)).toEqual(before);

  await repos.permissions.grant({
    entityId: account.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await f.context("bob").related(account.entityId)).messages!.items).toEqual([]);
  await f.db.update(member).set({ role: "admin" }).where(eq(member.userId, "bob"));
  expect((await f.context("bob").related(account.entityId)).messages!.items).toEqual([]);
  expect(await rejection(f.context("bob").messagePage([reply.id]))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "bob"));
  expect(await rejection(f.context("bob").attach(reply.id, account.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await chat.addMembers(conversation.id, ["bob@example.com"]);
  expect((await f.context("bob").related(account.entityId)).messages!.items).toHaveLength(1);
  expect(await rejection(f.context("bob").attach(reply.id, account.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  const contact = await repos.contacts.create({ displayName: "Shared customer" });
  expect(await f.context("bob").attach(reply.id, contact.entityId)).toBe(true);
  await repos.permissions.revoke({ entityId: account.entityId, actorEntityId: f.bob });
  expect((await f.context("bob").messagePage([reply.id]))[0]!.links).toMatchObject([
    { entityId: contact.entityId, entityType: "contact" },
  ]);
  expect(await f.context("bob").search({ query: "Private", kind: "deal" })).toEqual([]);
  await f.db.delete(messagingParticipants).where(eq(messagingParticipants.actorEntityId, f.bob));
  expect(await rejection(f.context("bob").messagePage([reply.id]))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await f.context("bob").related(contact.entityId)).messages!.items).toEqual([]);
  for (const target of [account.entityId, contact.entityId])
    expect(await rejection(f.context("outsider", f.orgB).attach(reply.id, target))).toBeInstanceOf(
      AccessDeniedError,
    );
});

test("interaction associations use real inherited entities and unlink preserves source provenance", async () => {
  const { repos, conversation, reply } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  const interaction = await repos.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date(),
    summary: "Approved call summary",
  });
  await f.context().attach(reply.id, interaction.entityId);
  await f.db.insert(messageEntityReferences).values({
    organizationId: f.orgA,
    conversationId: conversation.id,
    messageId: reply.id,
    entityId: interaction.entityId,
    entityType: "contact_interaction",
    purpose: "source",
    createdByActorEntityId: f.alice,
  });
  await f.context().detach(reply.id, interaction.entityId);
  expect((await f.context().messagePage([reply.id]))[0]!.links).toMatchObject([
    {
      entityType: "contact_interaction",
      title: "Approved call summary",
      purpose: "source",
      canRemove: false,
    },
  ]);
  await repos.entities.softDelete(interaction.entityId);
  expect((await f.context().messagePage([reply.id]))[0]!.links).toEqual([]);
  expect(await rejection(f.context().related(interaction.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("company and deal discussions stay explicit and hints never cross the endpoint boundary", async () => {
  const { repos, reply } = await contextConversation(f);
  const account = await repos.companies.createCompany({ name: "Customer business" });
  const stages = await repos.crm.ensurePipeline();
  const deal = await repos.crm.createDeal({
    title: "First pursuit",
    companyEntityId: account.entityId,
    stageId: stages[0]!.id,
  });
  const otherDeal = await repos.crm.createDeal({
    title: "Other pursuit",
    companyEntityId: account.entityId,
    stageId: stages[0]!.id,
  });
  const alice = await f.forSession("alice");
  const change = await alice.context.attach(reply.id, deal.entityId);
  const crmHints = change.hints.filter((hint) => hint.audience[0] === "entity");
  expect(crmHints).toEqual([
    {
      audience: realtimeKeys.entity(f.orgA, deal.entityId),
      domain: "records",
      entityType: "deal",
      entityId: deal.entityId,
      location: null,
      aspects: ["detail", "activity"],
    },
    {
      audience: realtimeKeys.entity(f.orgA, deal.entityId),
      domain: "records",
      entityType: "deal",
      entityId: deal.entityId,
      location: null,
      aspects: ["related", "activity"],
    },
  ]);
  const messageHints = change.hints.filter((hint) => hint.audience[0] === "conversation");
  expect(messageHints).toHaveLength(1);
  expect(messageHints[0]).not.toHaveProperty("entityId");
  expect(messageHints[0]).not.toHaveProperty("projectId");
  expect((await f.context().related(deal.entityId)).messages!.items).toHaveLength(1);
  expect((await f.context().related(account.entityId)).messages!.items).toEqual([]);
  expect((await f.context().related(otherDeal.entityId)).messages!.items).toEqual([]);
  await repos.crm.archive(deal.entityId, true);
  expect(await f.context().search({ query: "First", kind: "deal", editable: true })).toEqual([]);
  expect(await rejection(f.context().attach(reply.id, deal.entityId))).toBeInstanceOf(
    ValidationError,
  );
  expect((await f.context().related(deal.entityId)).messages!.items).toHaveLength(1);
});
