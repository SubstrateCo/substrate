import { AccessDeniedError, ConflictError } from "../../../errors";
import {
  member,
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
  const input = { requestId: crypto.randomUUID(), records: [{ name: "Customer" }] };
  const created = (await call("create_companies", input)).records[0]!.detail;
  expect(created.record).not.toHaveProperty("ownerActorEntityId");
  expect((await call("create_companies", input)).records[0]!.detail).toEqual(created);
  const listed = await call("list_companies", { query: "Customer" });
  expect(listed.items.map((row) => row.entityId)).toEqual([created.record.entityId]);
  expect(
    detail("company", await call("get_records", { recordId: other.entityId })).record,
  ).toHaveProperty("company.name", "Partner");
  expect(await rejection(call("get_records", { recordId: crypto.randomUUID() }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      call("create_companies", { ...input, records: [{ ...input.records[0], name: "Different" }] }),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("customer message creation preserves agent-authored provenance and replays its stored result", async () => {
  const { call, actor } = await fixture();
  const { reply } = await contextConversation(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      {
        name: "Reviewed company",
        summary: "Approved fact",
        sourceMessageId: reply.id,
        associate: true,
      },
    ],
  };
  const created = (await call("create_companies", input)).records[0]!.detail;
  const entityId = created.record.entityId;
  expect(created.record).toMatchObject({ name: "Reviewed company", summary: "Approved fact" });
  await call("update_companies", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: entityId, changes: { name: "Current company" } }],
  });
  // A retry returns what the first call returned; get_records reads the record as it is now.
  expect((await call("create_companies", input)).records[0]!.detail).toEqual(created);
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
  expect((await call("list_companies", {})).items).toHaveLength(1);
});

test("contact message creation replay requires current source access", async () => {
  const { call } = await fixture();
  const { reply, conversation } = await contextConversation(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "Buyer", sourceMessageId: reply.id }],
  };
  await call("create_contacts", input);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await rejection(call("create_contacts", input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toHaveLength(1);
});

test("customer message creation replay rejects a deleted source without restoring its reference", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: [{ name: "Customer", sourceMessageId: reply.id }],
  };
  await call("create_companies", input);
  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, reply.id));
  const references = await f.db.select().from(messageEntityReferences);
  expect(await rejection(call("create_companies", input))).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toEqual(references);
  expect((await call("list_companies", {})).items).toHaveLength(1);
});

test("MCP message associations link only the chosen record without waking", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const account = (
    await call("create_companies", {
      requestId: crypto.randomUUID(),
      records: [{ name: "Customer" }],
    })
  ).records[0]!.detail;
  const input = { messageId: reply.id, recordId: account.record.entityId };
  const wakes = await f.db.select().from(agentWorkItems);
  const attached = await call("update_record_links", {
    updates: [{ ...input, linked: true }],
    requestId: crypto.randomUUID(),
  });
  const retry = await call("update_record_links", {
    updates: [{ ...input, linked: true }],
    requestId: crypto.randomUUID(),
  });
  expect(attached).toEqual({ records: [{ ...input, relation: "related_to", linked: true }] });
  expect(retry).toEqual(attached);
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { entityId: account.record.entityId, purpose: "association" },
  ]);
  expect(await f.db.select().from(agentWorkItems)).toEqual(wakes);
  const thread = await call("read_thread", { messageId: reply.id });
  expect(thread.replies.items.find((item) => item.id === reply.id)?.records).toEqual([
    { type: "company", id: account.record.entityId, title: "Customer", kind: "attachment" },
  ]);
  expect(
    detail("company", await call("get_records", { recordId: account.record.entityId })).linked,
  ).toMatchObject({
    messages: [{ kind: "attachment", id: reply.id }],
    messageCount: 1,
  });
  expect(
    await call("update_record_links", {
      updates: [{ ...input, linked: false }],
      requestId: crypto.randomUUID(),
    }),
  ).toEqual({ records: [{ ...input, relation: "related_to", linked: false }] });
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect(
    detail("company", await call("get_records", { recordId: account.record.entityId })).record,
  ).toHaveProperty("company.name", "Customer");
});

test("customer message and entity links resolve all supported customer record types", async () => {
  const { call } = await fixture();
  const { reply } = await contextConversation(f);
  const account = (
    await call("create_companies", {
      requestId: crypto.randomUUID(),
      records: [{ name: "Customer" }],
    })
  ).records[0]!.detail;
  const contact = (
    await call("create_contacts", {
      requestId: crypto.randomUUID(),
      records: [{ displayName: "Buyer" }],
    })
  ).records[0]!.detail;
  const targets = [
    { type: "company", id: account.record.entityId },
    { type: "contact", id: contact.record.entityId },
  ] as const;
  for (const target of targets) {
    await call("update_record_links", {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: target.id, messageId: reply.id, linked: true }],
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
    await call("get_records", { recordId: account.record.entityId }),
  );
  expect(linked.records.map((record) => record.id).toSorted()).toEqual(
    targets
      .slice(1)
      .map((target) => target.id)
      .toSorted(),
  );
  expect(linked.recordCount).toBe(1);
});
