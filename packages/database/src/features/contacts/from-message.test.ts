import { workspaceContacts } from "../../core/contacts/workspace";
import { commit } from "../../core/effects";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError, ConflictError } from "../../errors";
import { entities, entityGrants, idempotentRequests, member } from "../../schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { messageEntityReferences } from "../context/schema";
import { messagingParticipants } from "../messaging/schema";
import { readExtensionSchema } from "../objects/extensions/catalog";
import { changeObjectFieldAvailability } from "../objects/field-availability";
import { createContactFromMessage, createContactFromMessageInContext } from "./from-message";
import { expect, test } from "bun:test";
import { and, eq, getTableName, inArray } from "drizzle-orm";

const f = setupDatabase();
const { companies, contacts } = workspaceContacts(f.orgA);
// The source's project and channel record their own creation separately.
const contactActivity = () =>
  f.db
    .select()
    .from(entityActivity)
    .where(inArray(entityActivity.entityType, ["contact", "company", "contact_interaction"]))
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

for (const [fieldId, value] of [
  ["notes", "Private note"],
  ["website", "https://customer.example"],
  ["domain", "customer.example"],
  ["summary", "Private summary"],
] as const) {
  test(`retiring ${fieldId} before the profile insert rolls back the entire message create`, async () => {
    const { reply } = await contextConversation(f);
    const source = input(reply.id);
    const request =
      fieldId === "notes"
        ? { ...source, kind: "contact" as const, fields: { displayName: "Buyer", notes: value } }
        : { ...source, fields: { ...source.fields, [fieldId]: value } };
    const table = request.kind === "contact" ? contacts : companies;
    const { context } = await workspaceContext(f.db, identity());
    const create = context.transaction(async (tx) => {
      // Pause only this transaction's profile insert, after the header and any earlier checks.
      const insert = tx.db.insert.bind(tx.db);
      tx.db.insert = (target) => {
        const builder = insert(target);
        if (getTableName(target) !== getTableName(table)) return builder;
        const values = builder.values.bind(builder);
        builder.values = (rows) => {
          const query = values(Array.isArray(rows) ? rows : [rows]);
          const execute = query.execute.bind(query);
          query.execute = async (...args) => {
            await changeObjectFieldAvailability(context, {
              objectKey: request.kind,
              fieldId,
              expectedSchemaVersion: 0,
              action: "retire",
            });
            return execute(...args);
          };
          return query;
        };
        return builder;
      };
      return createContactFromMessageInContext(tx, identity(), request);
    });
    expect(await rejection(create)).toBeInstanceOf(ConflictError);
    expect((await readExtensionSchema(context, request.kind)).retiredFieldIds).toContain(fieldId);
    expect(await f.db.select().from(entities).where(eq(entities.entityType, request.kind))).toEqual(
      [],
    );
    expect(await f.db.select().from(table)).toEqual([]);
    expect(
      await f.db
        .select()
        .from(idempotentRequests)
        .where(eq(idempotentRequests.requestId, source.requestId)),
    ).toEqual([]);
    expect(await f.db.select().from(messageEntityReferences)).toEqual([]);

    const retry =
      request.kind === "contact" ? { ...request, fields: { displayName: "Buyer" } } : source;
    const { result } = await createContactFromMessage(f.db, identity(), retry);
    expect(await f.db.select().from(table)).toMatchObject([
      { entityId: result.entityId, [fieldId]: fieldId === "summary" ? "" : null },
    ]);
    expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
      { entityId: result.entityId, messageId: reply.id, purpose: "source" },
    ]);
  });
}

test("concurrent replay creates one independent root, source, request, and activity without copying the message", async () => {
  const { reply, root } = await contextConversation(f);
  const request = input(reply.id);
  const [a, b] = await Promise.all([
    createContactFromMessage(f.db, identity(), request),
    createContactFromMessage(f.db, identity(), request),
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
    (await contactActivity().orderBy(entityActivity.action)).map((event) => [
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
      createContactFromMessage(f.db, identity(), { ...request, fields: { name: "Changed" } }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      createContactFromMessage(f.db, identity(), {
        ...request,
        kind: "contact",
        fields: { displayName: "Buyer" },
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(createContactFromMessage(f.db, identity(), { ...request, messageId: root.id })),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(createContactFromMessage(f.db, identity(), { ...request, associate: true })),
  ).toBeInstanceOf(ConflictError);
});

test("optional association can be removed without removing provenance; company readers cannot see the source", async () => {
  const { reply } = await contextConversation(f);
  const created = await createContactFromMessage(f.db, identity(), {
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
        createContactFromMessage(f.db, scope, {
          ...input(reply.id),
          organizationId: scope.organizationId,
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  expect(
    await rejection(
      createContactFromMessage(f.db, identity(), { ...input(reply.id), organizationId: f.orgB }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(companies)).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});

test("replay preserves current record edits and does not recreate removed source references", async () => {
  const { reply, repos } = await contextConversation(f);
  const request = input(reply.id);
  const created = await createContactFromMessage(f.db, identity(), request);
  await repos.companies.updateCompany(created.result.entityId, {
    name: "Later edit",
    summary: "Retained",
  });
  await f.db
    .delete(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, created.result.entityId));
  expect((await createContactFromMessage(f.db, identity(), request)).result).toEqual(
    created.result,
  );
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
  await createContactFromMessage(f.db, identity(), deleted);
  await chat.deleteMessage(reply.id);
  expect(await rejection(createContactFromMessage(f.db, identity(), deleted))).toBeInstanceOf(
    AccessDeniedError,
  );
  const revoked = input(root.id);
  await createContactFromMessage(f.db, identity(), revoked);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await rejection(createContactFromMessage(f.db, identity(), revoked))).toBeInstanceOf(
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
        await createContactFromMessageInContext(context, identity(), input(reply.id));
        throw new Error("abort after source creation");
      }),
    ),
  ).toMatchObject({ message: "abort after source creation" });
  expect(await f.db.select().from(entities)).toEqual(beforeEntities);
  expect(await f.db.select().from(entityGrants)).toEqual(beforeGrants);
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect(await contactActivity()).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});

test("contact creation retains the message source", async () => {
  const { reply, repos } = await contextConversation(f);
  const contact = await createContactFromMessage(f.db, identity(), {
    ...input(reply.id),
    kind: "contact",
    fields: { displayName: "Buyer" },
  });
  expect(await f.db.select().from(contacts)).toMatchObject([{ entityId: contact.result.entityId }]);
  expect((await repos.contacts.getContact(contact.result.entityId)).profile).toMatchObject({
    entityId: contact.result.entityId,
    displayName: "Buyer",
  });
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { entityId: contact.result.entityId, messageId: reply.id, purpose: "source" },
  ]);
});

test("a single message can be the source for both a company and a contact", async () => {
  const { reply, repos } = await contextConversation(f);
  const company = await createContactFromMessage(f.db, identity(), input(reply.id));
  const contact = await createContactFromMessage(f.db, identity(), {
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
    (await f.db.select().from(messageEntityReferences)).map((row) => row.entityId).sort(),
  ).toEqual([company.result.entityId, contact.result.entityId].sort());
  expect(await f.db.select().from(idempotentRequests)).toHaveLength(2);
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
  expect(await rejection(createContactFromMessage(f.db, bob, request))).toBeInstanceOf(
    AccessDeniedError,
  );
  await repos.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const created = await createContactFromMessage(f.db, bob, request);
  await repos.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await rejection(createContactFromMessage(f.db, bob, request))).toBeInstanceOf(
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
  const created = await createContactFromMessage(
    f.db,
    { ...identity(), actorEntityId: agent.actorId },
    input(reply.id),
  );
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { entityId: created.result.entityId, createdByActorEntityId: agent.actorId, purpose: "source" },
  ]);
  expect(
    (await contactActivity().orderBy(entityActivity.action)).map(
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
        return createContactFromMessageInContext(context, identity(), input(reply.id));
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(companies)).toHaveLength(1);
});
