import { companies } from "../../core/contacts/companies.schema";
import { commit } from "../../core/effects";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError, ConflictError } from "../../errors";
import {
  entities,
  entityGrants,
  contacts,
  idempotentRequests,
  member,
  organizationApps,
} from "../../schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { messageEntityReferences } from "../context/schema";
import { messagingParticipants } from "../messaging/schema";
import { createCrmFromMessage, createCrmFromMessageInContext } from "./from-message";
import { crmDeals } from "./schema";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();
// The source's project and channel record their own creation separately.
const crmActivity = () =>
  f.db
    .select()
    .from(entityActivity)
    .where(
      inArray(entityActivity.entityType, ["contact", "company", "deal", "contact_interaction"]),
    )
    .$dynamic();
const identity = () => ({ userId: "alice", organizationId: f.orgA });
function input(messageId: string) {
  return {
    organizationId: f.orgA,
    messageId,
    requestId: crypto.randomUUID(),
    consentToRecordAudience: true as const,
    kind: "company" as const,
    fields: { name: "Reviewed company" },
  };
}

test("concurrent replay creates one independent root, source, request, and activity without copying the message", async () => {
  const { reply, root } = await contextConversation(f);
  const request = input(reply.id);
  const [a, b] = await Promise.all([
    createCrmFromMessage(f.db, identity(), request),
    createCrmFromMessage(f.db, identity(), request),
  ]);
  expect(a.result).toEqual(b.result);
  expect(Object.keys(a.result).sort()).toEqual(["entityId", "entityType"]);
  const [account] = await f.db.select().from(companies);
  expect(account).toMatchObject({ entityId: a.result.entityId, summary: "" });
  const [entity] = await f.db
    .select()
    .from(entities)
    .where(eq(entities.entityId, a.result.entityId));
  expect(entity).toMatchObject({ accessEntityId: a.result.entityId, title: "Reviewed company" });
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    {
      messageId: reply.id,
      entityId: a.result.entityId,
      entityType: "company",
      purpose: "source",
      createdByActorEntityId: f.alice,
    },
  ]);
  expect(await f.db.select().from(idempotentRequests)).toHaveLength(1);
  expect(
    (await crmActivity().orderBy(entityActivity.action)).map((event) => [
      event.action,
      event.messageId,
    ]),
  ).toEqual([
    ["created", null],
    ["created_from_message", reply.id],
  ]);
  expect(await f.db.select().from(companies)).toHaveLength(1);
  expect(
    await f.db.select().from(entityGrants).where(eq(entityGrants.entityId, a.result.entityId)),
  ).toEqual([]);
  expect((await f.forActor(f.bob).companies.getCompany(a.result.entityId)).company.name).toBe(
    "Reviewed company",
  );
  expect(
    await rejection(
      createCrmFromMessage(f.db, identity(), { ...request, fields: { name: "Changed" } }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      createCrmFromMessage(f.db, identity(), {
        ...request,
        kind: "contact",
        fields: { displayName: "Buyer" },
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(createCrmFromMessage(f.db, identity(), { ...request, messageId: root.id })),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(createCrmFromMessage(f.db, identity(), { ...request, associate: true })),
  ).toBeInstanceOf(ConflictError);
});

test("optional association can be removed without removing provenance; CRM readers cannot see the source", async () => {
  const { reply } = await contextConversation(f);
  const created = await createCrmFromMessage(f.db, identity(), {
    ...input(reply.id),
    associate: true,
    fields: { name: "Company", summary: "Approved fact" },
  });
  await f.context().detach(reply.id, created.result.entityId);
  expect((await f.context().messagePage([reply.id]))[0]!.links).toMatchObject([
    { purpose: "source" },
  ]);
  expect(
    (await f.forActor(f.bob).companies.getCompany(created.result.entityId)).company.summary,
  ).toBe("Approved fact");
  expect((await f.context("bob").related(created.result.entityId)).messages!.items).toEqual([]);
  expect(await rejection(f.context("bob").messagePage([reply.id]))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("source must be readable in its host tenant, including for admins and cross-tenant guests", async () => {
  const { reply, chat, conversation } = await contextConversation(f);
  await f.db.update(member).set({ role: "admin" }).where(eq(member.id, "bob-a"));
  await chat.addMembers(conversation.id, ["outside@example.com"]);
  for (const scope of [
    { userId: "bob", organizationId: f.orgA },
    { userId: "outsider", organizationId: f.orgB },
  ]) {
    expect(
      await rejection(
        createCrmFromMessage(f.db, scope, {
          ...input(reply.id),
          organizationId: scope.organizationId,
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  expect(
    await rejection(
      createCrmFromMessage(f.db, identity(), { ...input(reply.id), organizationId: f.orgB }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(companies)).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});

test("replay preserves current record edits and does not recreate removed source references", async () => {
  const { reply, repos } = await contextConversation(f);
  const request = input(reply.id);
  const created = await createCrmFromMessage(f.db, identity(), request);
  await repos.companies.updateCompany(created.result.entityId, {
    name: "Later edit",
    summary: "Retained",
  });
  await f.db
    .delete(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, created.result.entityId));
  expect((await createCrmFromMessage(f.db, identity(), request)).result).toEqual(created.result);
  expect((await repos.companies.getCompany(created.result.entityId)).company).toMatchObject({
    name: "Later edit",
    summary: "Retained",
  });
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect(await f.db.select().from(companies)).toHaveLength(1);
});

test("replay after source deletion or revoked membership never recreates provenance or records", async () => {
  const { reply, root, conversation, chat } = await contextConversation(f);
  const deleted = input(reply.id);
  await createCrmFromMessage(f.db, identity(), deleted);
  await chat.deleteMessage(reply.id);
  expect(await rejection(createCrmFromMessage(f.db, identity(), deleted))).toBeInstanceOf(
    AccessDeniedError,
  );
  const revoked = input(root.id);
  await createCrmFromMessage(f.db, identity(), revoked);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await rejection(createCrmFromMessage(f.db, identity(), revoked))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await f.db.select().from(companies)).toHaveLength(2);
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(2);
});

test("caller rollback removes root, grants, source, activity, and retry identity", async () => {
  const { reply } = await contextConversation(f);
  const beforeEntities = await f.db.select().from(entities);
  const beforeGrants = await f.db.select().from(entityGrants);
  expect(
    await rejection(
      commit(f.db, async (tx) => {
        const { context } = await workspaceContext(tx, identity());
        await createCrmFromMessageInContext(context, identity(), input(reply.id));
        throw new Error("abort after source creation");
      }),
    ),
  ).toMatchObject({ message: "abort after source creation" });
  expect(await f.db.select().from(entities)).toEqual(beforeEntities);
  expect(await f.db.select().from(entityGrants)).toEqual(beforeGrants);
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect(await crmActivity()).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});

test("contact creation uses the canonical CRM wrapper and deal creation retains real participants", async () => {
  const { reply, repos } = await contextConversation(f);
  const contact = await createCrmFromMessage(f.db, identity(), {
    ...input(reply.id),
    kind: "contact",
    fields: { displayName: "Buyer" },
  });
  expect(await f.db.select().from(contacts)).toMatchObject([{ entityId: contact.result.entityId }]);
  expect((await repos.contacts.getContact(contact.result.entityId)).profile).toMatchObject({
    entityId: contact.result.entityId,
    displayName: "Buyer",
  });
  const stages = await repos.crm.ensurePipeline();
  const deal = await createCrmFromMessage(f.db, identity(), {
    ...input(reply.id),
    kind: "deal",
    fields: { title: "Sale", stageId: stages[0]!.id, contactEntityIds: [contact.result.entityId] },
  });
  expect((await repos.crm.getDeal(deal.result.entityId)).deal.title).toBe("Sale");
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(2);
});

test("a disabled CRM app allows companies and contacts from messages but blocks deals", async () => {
  const { reply, repos } = await contextConversation(f);
  const [stage] = await repos.crm.ensurePipeline();
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "crm")));
  const company = await createCrmFromMessage(f.db, identity(), input(reply.id));
  const contact = await createCrmFromMessage(f.db, identity(), {
    ...input(reply.id),
    kind: "contact",
    fields: { displayName: "Buyer" },
  });
  expect((await repos.companies.getCompany(company.result.entityId)).company.name).toBe(
    "Reviewed company",
  );
  expect((await repos.contacts.getContact(contact.result.entityId)).profile.displayName).toBe(
    "Buyer",
  );
  expect(
    await rejection(
      createCrmFromMessage(f.db, identity(), {
        ...input(reply.id),
        kind: "deal",
        fields: {
          title: "Blocked sale",
          stageId: stage!.id,
          companyEntityId: company.result.entityId,
        },
      }),
    ),
  ).toMatchObject({ name: "AppDisabledError" });
  expect(await f.db.select().from(crmDeals)).toEqual([]);
  expect(
    (await f.db.select().from(messageEntityReferences)).map((row) => row.entityId).sort(),
  ).toEqual([company.result.entityId, contact.result.entityId].sort());
  expect(await f.db.select().from(idempotentRequests)).toHaveLength(2);
});

test("invalid deal relationships roll back without leaving a root or source", async () => {
  const { reply, repos } = await contextConversation(f);
  const stages = await repos.crm.ensurePipeline();
  const foreignContact = await f
    .forActor(f.outsider, f.orgB)
    .contacts.createContact({ displayName: "Foreign buyer" });
  const before = await f.db.select().from(entities);
  expect(
    await rejection(
      createCrmFromMessage(f.db, identity(), {
        ...input(reply.id),
        kind: "deal",
        fields: {
          title: "Invalid",
          stageId: stages[0]!.id,
          contactEntityIds: [foreignContact.entityId],
        },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(entities)).toEqual(before);
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});

test("task-discussion sources require independent task access and retain the reviewed record after revocation", async () => {
  await f.verifyEmails();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Private project" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Evidence" });
  const conversationId = await repos.tasks.ensureDiscussion(task.entityId);
  const message = await f.messaging("alice").sendMessage(conversationId, "Private evidence");
  const bob = { userId: "bob", organizationId: f.orgA };
  const request = input(message.id);
  expect(await rejection(createCrmFromMessage(f.db, bob, request))).toBeInstanceOf(
    AccessDeniedError,
  );
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const created = await createCrmFromMessage(f.db, bob, request);
  await repos.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await rejection(createCrmFromMessage(f.db, bob, request))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await f.forActor(f.bob).companies.getCompany(created.result.entityId)).company.name).toBe(
    "Reviewed company",
  );
  expect((await f.context("bob").related(created.result.entityId)).messages!.items).toEqual([]);
});

test("trusted agent context is retained in source, activity, and request attribution", async () => {
  const { reply } = await contextConversation(f);
  const agent = await ownedAgent(f);
  const created = await createCrmFromMessage(
    f.db,
    { ...identity(), actorEntityId: agent.actorId },
    input(reply.id),
  );
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { entityId: created.result.entityId, createdByActorEntityId: agent.actorId, purpose: "source" },
  ]);
  expect(
    (await crmActivity().orderBy(entityActivity.action)).map(
      ({ entityId, actorEntityId, action }) => ({ entityId, actorEntityId, action }),
    ),
  ).toEqual(
    (["created", "created_from_message"] as const).map((action) => ({
      entityId: created.result.entityId,
      actorEntityId: agent.actorId,
      action,
    })),
  );
  expect(await f.db.select().from(idempotentRequests)).toMatchObject([
    { entityId: created.result.entityId, actorEntityId: agent.actorId },
  ]);
  expect(
    await rejection(
      commit(f.db, async (tx) => {
        const { context } = await workspaceContext(tx, {
          ...identity(),
          actorEntityId: agent.actorId,
        });
        return createCrmFromMessageInContext(context, identity(), input(reply.id));
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(companies)).toHaveLength(1);
});
