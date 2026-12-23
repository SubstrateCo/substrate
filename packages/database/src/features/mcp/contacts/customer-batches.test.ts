import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { columnDefinition } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { idempotentRequests } from "../../../core/requests/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { entities, messageEntityReferences, messagingMessages } from "../../../schema";
import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { expect, test } from "bun:test";
import { eq, or } from "drizzle-orm";

const f = setupDatabase();

async function tools() {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const call = <K extends Parameters<typeof fixture.call>[0]>(
    tool: K,
    input: Parameters<typeof fixture.call>[1],
  ) => fixture.call(tool, input, turn);
  return { ...fixture, call };
}

const customerKinds = [
  { kind: "company", create: "create_companies", update: "update_companies" },
  { kind: "contact", create: "create_contacts", update: "update_contacts" },
] as const;

for (const { kind, create, update } of customerKinds) {
  test(`${kind} batches preserve source and extension details, replay, and reject stale later items atomically`, async () => {
    const { call } = await tools();
    const { reply } = await contextConversation(f);
    const field = columnDefinition.parse({ id: crypto.randomUUID(), name: "Region", type: "text" });
    await provisionExtensionFields(
      new RepositoryContext(f.db, {
        organizationId: f.orgA,
        actorEntityId: f.alice,
        userId: "alice",
      }),
      {
        objectKey: kind,
        owner: "workspace",
        expectedSchemaVersion: 0,
        fields: [field],
      },
    );
    const input = {
      requestId: crypto.randomUUID(),
      records: ["First", "Second"].map((name) => ({
        ...(kind === "company" ? { name, summary: "Keep" } : { displayName: name, notes: "Keep" }),
        sourceMessageId: reply.id,
        associate: true,
        extensions: {
          expectedSchemaVersion: 1,
          expectedVersion: 0,
          set: { [field.id]: name },
        },
      })),
    };
    const created = await call(create, input);
    const ids = created.records.map((record) => record.recordId);
    expect(new Set(ids).size).toBe(2);
    expect(created.records.map((record) => record.detail.extensions?.values)).toEqual([
      { [field.id]: "First" },
      { [field.id]: "Second" },
    ]);
    expect(await call(create, input)).toEqual(created);
    expect(
      await f.db
        .select({ operation: idempotentRequests.operation })
        .from(idempotentRequests)
        .where(
          or(
            eq(idempotentRequests.requestId, input.requestId),
            eq(idempotentRequests.operation, "contact_from_message"),
          ),
        ),
    ).toEqual([{ operation: create }]);
    const references = await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.messageId, reply.id));
    for (const recordId of ids) {
      expect(
        references
          .filter((reference) => reference.entityId === recordId)
          .map((reference) => reference.purpose)
          .sort(),
      ).toEqual(["association", "source"]);
    }
    const before = [];
    for (const recordId of ids) {
      before.push({
        recordId,
        record: await call("get_record", { recordId, includeMetadata: true }),
        activity: await call("list_activity", { recordId }),
      });
    }
    const patch = {
      requestId: crypto.randomUUID(),
      updates: ids.map((recordId, index) => ({
        recordId,
        changes: {
          ...(kind === "company" ? { summary: "Changed" } : { notes: "Changed" }),
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: index === 0 ? 1 : 0,
            set: { [field.id]: "Changed" },
          },
        },
      })),
    };
    expect(await rejection(call(update, patch))).toBeInstanceOf(ConflictError);
    for (const snapshot of before) {
      expect(
        await call("get_record", { recordId: snapshot.recordId, includeMetadata: true }),
      ).toEqual(snapshot.record);
      expect(await call("list_activity", { recordId: snapshot.recordId })).toEqual(
        snapshot.activity,
      );
    }
    const valid = {
      ...patch,
      updates: patch.updates.map((item) => ({
        ...item,
        changes: {
          ...item.changes,
          extensions: { ...item.changes.extensions, expectedVersion: 1 },
        },
      })),
    };
    const updated = await call(update, valid);
    expect(updated.records.map((record) => record.recordId)).toEqual(ids);
    expect(updated.records.map((record) => record.detail.extensions)).toEqual([
      { schemaVersion: 1, version: 2, values: { [field.id]: "Changed" } },
      { schemaVersion: 1, version: 2, values: { [field.id]: "Changed" } },
    ]);
    expect(await call(update, valid)).toEqual(updated);
    expect(await call(create, input)).toEqual(created);
    await f.db
      .update(entities)
      .set({ deletedAt: new Date() })
      .where(eq(entities.entityId, ids[1]!));
    expect(await rejection(call(create, input))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(call(update, valid))).toBeInstanceOf(AccessDeniedError);
  });

  test(`${kind} source batch rollback permits retry and replay checks every source message`, async () => {
    const { call } = await tools();
    const { root, reply } = await contextConversation(f);
    const input = {
      requestId: crypto.randomUUID(),
      records: [root.id, reply.id].map((sourceMessageId, index) => ({
        ...(kind === "company"
          ? { name: `Company ${index}` }
          : { displayName: `Contact ${index}` }),
        sourceMessageId,
        ...(index === 1 && { extensions: { expectedSchemaVersion: 1, expectedVersion: 0 } }),
      })),
    };
    const before = await f.db.select().from(messageEntityReferences);
    expect(await rejection(call(create, input))).toBeInstanceOf(ConflictError);
    expect(await f.db.select().from(messageEntityReferences)).toEqual(before);
    const valid = {
      ...input,
      records: input.records.map(({ extensions: _extensions, ...record }) => record),
    };
    const created = await call(create, valid);
    expect(created.records).toHaveLength(2);
    expect(await call(create, valid)).toEqual(created);
    await f.db
      .update(messagingMessages)
      .set({ deletedAt: new Date(), body: "" })
      .where(eq(messagingMessages.id, reply.id));
    expect(await rejection(call(create, valid))).toBeInstanceOf(AccessDeniedError);
    expect((await call("get_record", { recordId: created.records[0]!.recordId })).recordId).toBe(
      created.records[0]!.recordId,
    );
  });

  test(`${kind} update batches refuse foreign later targets without changing earlier records`, async () => {
    const { call } = await tools();
    const created = await call(create, {
      requestId: crypto.randomUUID(),
      records: [kind === "company" ? { name: "Local" } : { displayName: "Local" }],
    });
    const recordId = created.records[0]!.recordId;
    const outsider = f.forActor(f.outsider, f.orgB);
    const foreign =
      kind === "company"
        ? await outsider.companies.createCompany({ name: "Foreign" })
        : await outsider.contacts.createContact({ displayName: "Foreign" });
    const before = await call("get_record", { recordId });
    expect(
      await rejection(
        call(update, {
          requestId: crypto.randomUUID(),
          updates: [
            {
              recordId,
              changes:
                kind === "company" ? { summary: "Must roll back" } : { notes: "Must roll back" },
            },
            {
              recordId: foreign.entityId,
              changes: kind === "company" ? { summary: "Hidden" } : { notes: "Hidden" },
            },
          ],
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await call("get_record", { recordId })).toEqual(before);
  });
}

test("contact batches roll back earlier detail writes when a later phone lacks its country", async () => {
  const { call } = await tools();
  const records: WorkspaceApiRequest["input"][] = [
    { displayName: "First", email: "first@example.test" },
    { displayName: "Second", phone: "415-555-0199" },
  ];
  const input = {
    requestId: crypto.randomUUID(),
    records,
  };
  const error = await rejection(call("create_contacts", input));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("no country");
  expect((await call("list_contacts", {})).items).toEqual([]);
  expect((await call("list_contacts", { email: "first@example.test" })).items).toEqual([]);
  const created = await call("create_contacts", {
    ...input,
    records: [input.records[0]!, { ...input.records[1]!, phoneCountryCode: "US" }],
  });
  expect(created.records[0]!.detail.record).toMatchObject({
    displayName: "First",
    identifiers: [{ value: "first@example.test" }],
  });
  expect(created.records[1]!.detail.record).toMatchObject({
    displayName: "Second",
    identifiers: [{ normalizedValue: "+14155550199" }],
  });
});

test("interaction batches keep all participants and source publication replay, and roll back invalid later updates", async () => {
  const { call } = await tools();
  const { reply } = await contextConversation(f);
  const contacts = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "Ada" }, { displayName: "Ben" }],
  });
  const participants = contacts.records.map((record) => record.recordId);
  const records: WorkspaceApiRequest["input"][] = [
    {
      participants,
      kind: "call",
      occurredAt: "2026-11-02T10:00:00Z",
      endedAt: "2026-11-02T10:30:00Z",
      summary: "Manual",
    },
    {
      participants,
      kind: "message",
      occurredAt: "2026-11-02T11:00:00Z",
      sourceMessageId: reply.id,
      summary: "Published",
    },
  ];
  const input = {
    requestId: crypto.randomUUID(),
    records,
  };
  const created = await call("create_interactions", input);
  const [manual, published] = created.records;
  expect(created.records.map((record) => record.detail.record.summary)).toEqual([
    "Manual",
    "Published",
  ]);
  expect(await call("create_interactions", input)).toEqual(created);
  for (const recordId of participants) {
    expect((await call("list_interactions", { entityId: recordId })).items).toHaveLength(2);
  }
  const republished = await call("create_interactions", {
    requestId: crypto.randomUUID(),
    records: [input.records[1]!],
  });
  expect(republished.records[0]!.recordId).toBe(published!.recordId);
  const updates: { recordId: string; changes: WorkspaceApiRequest["input"] }[] = [
    { recordId: manual!.recordId, changes: { summary: "Must roll back" } },
    { recordId: published!.recordId, changes: { kind: "call" } },
  ];
  const invalid = {
    requestId: crypto.randomUUID(),
    updates,
  };
  expect(await rejection(call("update_interactions", invalid))).toBeInstanceOf(ValidationError);
  expect(
    detail("contact_interaction", await call("get_record", { recordId: manual!.recordId })),
  ).toMatchObject({ interaction: { summary: "Manual" } });
  const valid = {
    ...invalid,
    updates: [
      { recordId: manual!.recordId, changes: { summary: "Corrected manual" } },
      { recordId: published!.recordId, changes: { summary: "Corrected published" } },
    ],
  };
  const updated = await call("update_interactions", valid);
  expect(updated.records.map((record) => record.detail.record.summary)).toEqual([
    "Corrected manual",
    "Corrected published",
  ]);
  expect(await call("update_interactions", valid)).toEqual(updated);
  expect(await call("create_interactions", input)).toEqual(created);
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, published!.recordId));
  expect(await rejection(call("create_interactions", input))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(call("update_interactions", valid))).toBeInstanceOf(AccessDeniedError);
});
