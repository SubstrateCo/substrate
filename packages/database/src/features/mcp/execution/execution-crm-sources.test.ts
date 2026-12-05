import { AccessDeniedError, ConflictError } from "../../../errors";
import {
  entities,
  member,
  contactInteractions,
  agentWorkItems,
  messageEntityReferences,
  messagingMessages,
  messagingParticipants,
} from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const { fixture } = executionFixture(f);

test("company tools share companies with the workspace and replay without duplicate records", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const other = await f.forActor(f.bob).companies.createCompany({ name: "Partner" });
  const input = { requestId: crypto.randomUUID(), name: "Customer" };
  const created = await call("create_company", input);
  expect(created.record).not.toHaveProperty("ownerActorEntityId");
  expect(await call("create_company", input)).toEqual(created);
  const listed = await call("list_crm_records", { kind: "company", search: "Customer" });
  expect(listed.items.map((row) => row.entityId)).toEqual([created.record.entityId]);
  expect(
    detail("company", await call("get_record", { recordId: other.entityId })).record,
  ).toHaveProperty("company.name", "Partner");
  expect(await rejection(call("get_record", { recordId: crypto.randomUUID() }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(call("create_company", { ...input, name: "Different" }))).toBeInstanceOf(
    ConflictError,
  );
});

test("CRM message creation preserves agent-authored provenance and replays its stored result", async () => {
  const { call, actor } = await fixture();
  const { reply } = await contextConversation(f);
  const input = {
    name: "Reviewed company",
    summary: "Approved fact",
    sourceMessageId: reply.id,
    requestId: crypto.randomUUID(),
    associate: true,
  };
  const created = await call("create_company", input);
  const entityId = created.record.entityId;
  expect(created.record).toMatchObject({ name: "Reviewed company", summary: "Approved fact" });
  await call("update_company", {
    requestId: crypto.randomUUID(),
    entityId,
    name: "Current company",
  });
  // A retry returns what the first call returned; get_record reads the record as it is now.
  expect(await call("create_company", input)).toEqual(created);
  const refs = await f.db
    .select()
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, entityId));
  expect(refs.map((row) => row.purpose).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "association",
    "source",
  ]);
  expect(
    refs.every(
      (row) => row.messageId === reply.id && row.createdByActorEntityId === actor.entityId,
    ),
  ).toBe(true);
  expect((await call("list_crm_records", { kind: "company" })).items).toHaveLength(1);
});

test("contact message creation replay requires current source access", async () => {
  const { call } = await fixture();
  const { reply, conversation } = await contextConversation(f);
  const input = {
    displayName: "Buyer",
    sourceMessageId: reply.id,
    requestId: crypto.randomUUID(),
  };
  await call("create_contact", input);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await rejection(call("create_contact", input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(1);
});

test("CRM message creation replay rejects a deleted source without restoring its reference", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const input = {
    name: "Customer",
    sourceMessageId: reply.id,
    requestId: crypto.randomUUID(),
  };
  await call("create_company", input);
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, reply.id));
  const references = await f.db.select().from(messageEntityReferences);
  expect(await rejection(call("create_company", input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toEqual(references);
  expect((await call("list_crm_records", { kind: "company" })).items).toHaveLength(1);
});

test("CRM message creation replay cannot return an inaccessible created record", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const { reply } = await contextConversation(f);
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
  // A deal is shared through grants, so its creator can lose access to it.
  const input = {
    title: "Sale",
    companyEntityId: company.entityId,
    stageId: stage!.id,
    sourceMessageId: reply.id,
    requestId: crypto.randomUUID(),
  };
  const { entityId } = (await call("create_crm_deal", input)).record;
  await f.forActor(f.alice).permissions.grant({ entityId, actorEntityId: f.bob, level: "owner" });
  await f.forActor(f.bob).permissions.revoke({ entityId, actorEntityId: f.alice });
  expect(await rejection(call("create_crm_deal", input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(1);
});

test("CRM message creation replay refuses a stored deal whose company nobody can read", async () => {
  const { call } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const { reply } = await contextConversation(f);
  const bob = f.forActor(f.bob);
  const account = await bob.companies.createCompany({ name: "Private account name" });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const input = {
    title: "Sale",
    companyEntityId: account.entityId,
    stageId: stage!.id,
    sourceMessageId: reply.id,
    requestId: crypto.randomUUID(),
  };
  const created = await call("create_crm_deal", input);
  expect(created.record).toHaveProperty("companyEntityId", account.entityId);
  // Companies are shared with every member; a deleted company is the one nobody can read.
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, account.entityId));
  // The stored result names the company, so a replay must not return it.
  expect(await rejection(call("create_crm_deal", input))).toBeInstanceOf(AccessDeniedError);
});

test("CRM MCP message publication retains provenance and returns later edits on retry", async () => {
  const { call } = await fixture();
  const { repos, reply } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Buyer" });
  const input = {
    participants: [contact.entityId],
    sourceMessageId: reply.id,
    kind: "message",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Approved summary.",
  };
  // One message makes one interaction, so a new request for it returns the existing one.
  const publish = () => call("create_interaction", { ...input, requestId: crypto.randomUUID() });
  const first = await publish();
  expect(first.record.origin).toBe("message_publication");
  await repos.contactInteractions.update(first.record.entityId, { summary: "Later correction." });
  const retry = await publish();
  expect(retry.record.entityId).toBe(first.record.entityId);
  expect(retry.record.summary).toBe("Later correction.");
  expect(
    (await f.db.select().from(messageEntityReferences)).filter(
      (row) => row.entityId === first.record.entityId,
    ),
  ).toMatchObject([{ messageId: reply.id, purpose: "source" }]);
  await repos.contactInteractions.softDelete(first.record.entityId);
  expect(await rejection(publish())).toBeInstanceOf(AccessDeniedError);
});

test("CRM MCP message associations link only the chosen record without publishing or waking", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const input = { messageId: reply.id, recordId: account.record.entityId };
  const wakes = await f.db.select().from(agentWorkItems);
  const attached = await call("link_records", { ...input, requestId: crypto.randomUUID() });
  const retry = await call("link_records", { ...input, requestId: crypto.randomUUID() });
  expect(attached).toEqual({ linked: true });
  expect(retry).toEqual({ linked: true });
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { entityId: account.record.entityId, purpose: "association" },
  ]);
  expect(await f.db.select().from(agentWorkItems)).toEqual(wakes);
  expect(await f.db.select().from(contactInteractions)).toEqual([]);
  const thread = await call("read_thread", { messageId: reply.id });
  expect(thread.replies.items.find((item) => item.id === reply.id)?.records).toEqual([
    { type: "company", id: account.record.entityId, title: "Customer", kind: "attachment" },
  ]);
  expect(
    detail("company", await call("get_record", { recordId: account.record.entityId })).linked,
  ).toMatchObject({
    messages: [{ kind: "attachment", id: reply.id }],
    messageCount: 1,
  });
  expect(await call("unlink_records", { ...input, requestId: crypto.randomUUID() })).toEqual({
    linked: false,
  });
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect(
    detail("company", await call("get_record", { recordId: account.record.entityId })).record,
  ).toHaveProperty("company.name", "Customer");
});

test("CRM message and entity links resolve all supported customer record types", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const account = await call("create_company", {
    requestId: crypto.randomUUID(),
    name: "Customer",
  });
  const contact = await call("create_contact", {
    requestId: crypto.randomUUID(),
    displayName: "Buyer",
  });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const deal = await call("create_crm_deal", {
    requestId: crypto.randomUUID(),
    title: "Sale",
    companyEntityId: account.record.entityId,
    stageId: stage!.id,
  });
  const interaction = await call("create_interaction", {
    requestId: crypto.randomUUID(),
    participants: [contact.record.entityId],
    kind: "call",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Customer call",
  });
  const targets = [
    { type: "company", id: account.record.entityId },
    { type: "contact", id: contact.record.entityId },
    { type: "deal", id: deal.record.entityId },
    { type: "contact_interaction", id: interaction.record.entityId },
  ] as const;
  for (const target of targets) {
    await call("link_records", {
      requestId: crypto.randomUUID(),
      recordId: target.id,
      messageId: reply.id,
    });
    expect(
      (await call("list_related", { recordId: target.id, group: "messages" })).messages?.items,
    ).toMatchObject([{ messageId: reply.id, purpose: "association" }]);
    if (target.type !== "company")
      await f
        .forActor(f.alice)
        .links.create({ entityId: account.record.entityId, otherEntityId: target.id });
  }
  const thread = await call("read_thread", { messageId: reply.id });
  expect(
    thread.replies.items
      .find((item) => item.id === reply.id)!
      .records.map((record) => record.type)
      .toSorted((a, b) => a.localeCompare(b)),
  ).toEqual(targets.map((target) => target.type).toSorted((a, b) => a.localeCompare(b)));
  const { linked } = detail(
    "company",
    await call("get_record", { recordId: account.record.entityId }),
  );
  expect(linked.records.map((record) => record.id).toSorted()).toEqual(
    targets
      .slice(1)
      .map((target) => target.id)
      .toSorted(),
  );
  expect(linked.recordCount).toBe(3);
});
