import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../../core/repository-context";
import { idempotentRequests } from "../../../core/requests/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { entities, messageEntityReferences, messagingMessages } from "../../../schema";
import { detail, dmToolsFixture } from "../../../testing/agent-work/mcp";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { expect, test } from "bun:test";
import { eq, or } from "drizzle-orm";

const f = setupDatabase();

const customerKinds = [
  { kind: "company", create: "create_companies", update: "update_companies" },
  { kind: "contact", create: "create_contacts", update: "update_contacts" },
] as const;

for (const { kind, create, update } of customerKinds) {
  test(`${kind} batches preserve source and extension details, replay, and reject stale later items atomically`, async () => {
    const { call } = await dmToolsFixture(f);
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
        record: await call("get_records", { recordId, includeMetadata: true }),
        activity: await call("list_activity", { recordId }),
      });
    }
    const patch = {
      requestId: crypto.randomUUID(),
      updates: ids.map((recordId, index) => ({
        recordId,
        changes: {
          ...(kind === "company" ? { summary: "Changed" } : { notes: "Changed" }),
          ...(kind === "contact" && {
            details: [{ action: "addUrl", url: "https://example.test" }],
          }),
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
        await call("get_records", { recordId: snapshot.recordId, includeMetadata: true }),
      ).toEqual(snapshot.record);
      expect(await call("list_activity", { recordId: snapshot.recordId })).toEqual(
        snapshot.activity,
      );
    }
    const valid = {
      requestId: patch.requestId,
      recordIds: ids,
      changes: {
        ...patch.updates[0]!.changes,
        extensions: { ...patch.updates[0]!.changes.extensions, expectedVersion: 1 },
      },
    };
    const updated = await call(update, valid);
    expect(updated.records.map((record) => record.recordId)).toEqual(ids);
    if (kind === "contact") {
      for (const { recordId } of updated.records)
        expect(
          detail("contact", await call("get_records", { recordId })).record.urls,
        ).toMatchObject([{ url: "https://example.test" }]);
    }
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
    const { call } = await dmToolsFixture(f);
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
    expect((await call("get_records", { recordId: created.records[0]!.recordId })).recordId).toBe(
      created.records[0]!.recordId,
    );
  });

  test(`${kind} update batches refuse foreign later targets without changing earlier records`, async () => {
    const { call } = await dmToolsFixture(f);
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
    const before = await call("get_records", { recordId });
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
    expect(await call("get_records", { recordId })).toEqual(before);
  });
}

test("contact batches roll back earlier detail writes when a later phone lacks its country", async () => {
  const { call } = await dmToolsFixture(f);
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
