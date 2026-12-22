import type { OptionalAppId } from "@substrate/contracts/apps";

import { organizationApps } from "../../core/apps/schema";
import { AccessDeniedError, AppDisabledError } from "../../errors";
import {
  entities,
  entityLinks,
  messageEntityReferences,
  notifications,
  storedFiles,
} from "../../schema";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { createCrmFromMessage } from "../crm/from-message";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function setApp(appId: OptionalAppId, enabled: boolean) {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId, enabled })
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled },
    });
}

test("disabling Tasks hides direct IDs, discussion messages, search, backlinks, files and notifications without deleting data", async () => {
  await f.verifyEmails();
  const a = f.forActor(f.alice);
  const project = await a.projects.create({ name: "Secret launch" });
  const task = await a.tasks.create({
    projectEntityId: project.entityId,
    title: "Secret shipment",
  });
  const contact = await a.contacts.create({ displayName: "Shared buyer" });
  await a.links.create({ entityId: contact.entityId, otherEntityId: task.entityId });
  const discussionId = await a.tasks.ensureDiscussion(task.entityId);
  const chat = f.messaging("alice");
  const discussionMessage = await chat.sendMessage(discussionId, "Private task discussion");
  const channel = await chat.createConversation({ kind: "channel", name: "Shared" });
  const reference = await chat.sendMessage(channel.id, `See @[task:${task.entityId}]`);
  const session = await f.forSession("alice");
  const [file] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename: "secret.txt",
      contentType: "text/plain",
      size: 6,
      objectKey: crypto.randomUUID(),
      sha256: "a".repeat(64),
    })
    .returning();
  await session.files.add(task.entityId, [file!.id]);
  const [attachment] = await session.files.list(task.entityId);
  await f.db.insert(notifications).values({
    organizationId: f.orgA,
    recipientActorEntityId: f.alice,
    entityId: task.entityId,
    kind: "assignment",
    eventKey: "app-test",
  });
  expect((await session.context.messagePage([reference.id]))[0]!.links).toMatchObject([
    { title: task.title },
  ]);
  expect(await session.feed.hasUnread()).toBe(true);
  const linksBefore = await f.db.select().from(entityLinks);
  const referencesBefore = await f.db.select().from(messageEntityReferences);

  await setApp("tasks", false);
  for (const operation of [
    () => a.entities.get(task.entityId),
    () => a.tasks.get(task.entityId),
    () => a.projects.get(project.entityId),
    () => session.files.list(task.entityId),
    () => session.files.content(task.entityId, attachment!.id),
    () => a.tasks.update(task.entityId, { title: "Changed" }),
  ])
    expect(await rejection(operation())).toBeInstanceOf(AppDisabledError);
  expect(await rejection(f.forActor(f.bob).tasks.get(task.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  for (const operation of [
    () => chat.listMessages(discussionId),
    () => session.context.messagePage([discussionMessage.id]),
  ])
    expect(await rejection(operation())).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(a.projects.create({ name: "New" }))).toBeInstanceOf(AppDisabledError);
  const saved = await a.library.list({ view: "all", limit: 50 });
  // Files is a core app. The uploader's indexed file survives disabling Tasks, not its task context.
  expect(await session.context.search({ query: "Secret" })).toEqual([
    { id: saved.items[0]!.entityId, kind: "file", title: "secret.txt" },
  ]);
  expect((await session.context.messagePage([reference.id]))[0]!.links).toEqual([]);
  expect(await a.links.list(contact.entityId)).toEqual([]);
  expect(await session.feed.list()).toEqual([]);
  expect(await session.feed.hasUnread()).toBe(false);
  expect(await session.context.search({ query: "See", kind: "message" })).toMatchObject([
    { id: reference.id, excerpt: "See a task" },
  ]);
  expect((await chat.listConversations(discussionId)).some((row) => row.id === discussionId)).toBe(
    false,
  );
  expect(await f.db.select().from(entityLinks)).toEqual(linksBefore);
  expect(await f.db.select().from(messageEntityReferences)).toEqual(referencesBefore);
  expect(
    (await f.db.select().from(entities).where(eq(entities.entityId, task.entityId)))[0]?.title,
  ).toBe(task.title);
  expect(
    (await f.db.select().from(entities).where(eq(entities.entityId, task.entityId)))[0]?.deletedAt,
  ).toBeNull();

  await setApp("tasks", true);
  expect((await a.tasks.get(task.entityId)).title).toBe(task.title);
  expect((await session.context.messagePage([reference.id]))[0]!.links).toMatchObject([
    { title: task.title },
  ]);
});

test("CRM is independent of Tasks, but follow-ups need both apps and retain record access checks", async () => {
  const a = f.forActor(f.alice);
  const account = await a.companies.createCompany({ name: "Customer" });
  const project = await a.projects.create({ name: "Follow-ups" });
  await setApp("tasks", false);
  const stages = await a.crm.ensurePipeline();
  const deal = await a.crm.createDeal({
    title: "Sale",
    companyEntityId: account.entityId,
    stageId: stages[0]!.id,
  });
  expect((await a.crm.getDeal(deal.entityId)).deal.title).toBe("Sale");
  expect(await rejection(f.forActor(f.bob).crm.getDeal(deal.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      a.crm.createFollowUp({
        entityId: deal.entityId,
        projectEntityId: project.entityId,
        title: "Call",
        requestId: crypto.randomUUID(),
        consentToTaskAudience: true,
      }),
    ),
  ).toBeInstanceOf(AppDisabledError);
  await setApp("tasks", true);
  await setApp("crm", false);
  expect((await a.projects.get(project.entityId)).name).toBe("Follow-ups");
  expect(await rejection(a.entities.get(deal.entityId))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(a.crm.pipeline())).toBeInstanceOf(AppDisabledError);
  // Companies are core: they do not need the CRM app.
  expect((await a.companies.createCompany({ name: "Allowed" })).name).toBe("Allowed");
});

test("contacts keep their archive state and companies while CRM is off", async () => {
  const a = f.forActor(f.alice);
  const contact = await a.contacts.createContact({ displayName: "Buyer" });
  const account = await a.companies.createCompany({ name: "Workspace company" });
  await a.contacts.setAffiliation({
    contactEntityId: contact.entityId,
    companyEntityId: account.entityId,
    title: "CEO",
    isPrimary: true,
  });
  await a.contacts.archive(contact.entityId, true);
  await setApp("crm", false);
  expect(await a.contacts.getContact(contact.entityId)).toMatchObject({
    profile: { displayName: "Buyer" },
    affiliations: [{ company: { entityId: account.entityId }, affiliation: { title: "CEO" } }],
    archivedAt: expect.any(Date),
  });
  expect(await a.contacts.listContacts({ archived: "archived" })).toMatchObject([
    { contact: { entityId: contact.entityId } },
  ]);
  expect(await a.contacts.listContacts()).toEqual([]);
  await a.contacts.archive(contact.entityId, false);
  expect((await a.contacts.getContact(contact.entityId)).archivedAt).toBeNull();
  expect((await a.contacts.createContact({ displayName: "New buyer" })).displayName).toBe(
    "New buyer",
  );
  expect(
    (await a.contacts.updateContact(contact.entityId, { displayName: "Updated buyer" }))
      .displayName,
  ).toBe("Updated buyer");
  expect((await a.activity.list(account.entityId)).items.map((item) => item.action)).toEqual([
    "context_linked",
    "created",
  ]);
});

test("contact activity, timeline and creation from a message work while CRM is off", async () => {
  const { reply } = await contextConversation(f);
  const a = f.forActor(f.alice);
  const contact = await a.contacts.createContact({ displayName: "Buyer" });
  await a.contacts.updateContact(contact.entityId, { notes: "Prefers email" });
  await a.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    summary: "Intro call",
    occurredAt: new Date("2026-01-02T10:00:00.000Z"),
  });
  await setApp("crm", false);
  const identity = { userId: "alice", organizationId: f.orgA };

  expect((await a.activity.list(contact.entityId)).items.map((item) => item.action)).toEqual([
    "interaction_created",
    "updated",
    "created",
  ]);
  expect(await a.crm.timeline(contact.entityId)).toMatchObject([{ summary: "Intro call" }]);
  const source = {
    organizationId: f.orgA,
    messageId: reply.id,
    consentToRecordAudience: true as const,
  };
  const created = await createCrmFromMessage(f.db, identity, {
    ...source,
    requestId: crypto.randomUUID(),
    kind: "contact",
    fields: { displayName: "Lead from chat" },
  });
  expect((await a.contacts.getContact(created.result.entityId)).profile.displayName).toBe(
    "Lead from chat",
  );
  const company = await createCrmFromMessage(f.db, identity, {
    ...source,
    requestId: crypto.randomUUID(),
    kind: "company",
    fields: { name: "Company from chat" },
  });
  expect((await a.companies.getCompany(company.result.entityId)).company.name).toBe(
    "Company from chat",
  );
  expect(
    await rejection(
      createCrmFromMessage(f.db, identity, {
        ...source,
        requestId: crypto.randomUUID(),
        kind: "deal",
        fields: {
          title: "Deal",
          stageId: crypto.randomUUID(),
          contactEntityIds: [contact.entityId],
        },
      }),
    ),
  ).toBeInstanceOf(AppDisabledError);
});

test("disabled CRM associations lose metadata in generic message context while ordinary messages and edges remain", async () => {
  await f.verifyEmails();
  const a = f.forActor(f.alice);
  const contact = await a.contacts.create({ displayName: "Shared buyer" });
  const [stage] = await a.crm.ensurePipeline();
  const account = await a.crm.createDeal({
    title: "Secret deal",
    contactEntityIds: [contact.entityId],
    stageId: stage!.id,
  });
  await a.links.create({ entityId: contact.entityId, otherEntityId: account.entityId });
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "Shared" });
  const message = await chat.sendMessage(channel.id, "Ordinary discussion");
  const session = await f.forSession("alice");
  await session.context.attach(message.id, account.entityId);
  expect((await session.context.messagePage([message.id]))[0]!.links).toMatchObject([
    { title: "Secret deal" },
  ]);
  const edges = await f.db.select().from(messageEntityReferences);
  await setApp("crm", false);
  expect((await session.context.messagePage([message.id]))[0]!.links).toEqual([]);
  expect(await session.context.messagePage([message.id])).toMatchObject([{ links: [] }]);
  expect(await session.context.search({ query: "Secret", kind: "deal" })).toEqual([]);
  expect(await a.links.list(contact.entityId)).toEqual([]);
  expect((await chat.listMessages(channel.id))[0]?.body).toBe("Ordinary discussion");
  expect(await rejection(session.context.related(account.entityId))).toBeInstanceOf(
    AppDisabledError,
  );
  expect(await f.db.select().from(messageEntityReferences)).toEqual(edges);
});
