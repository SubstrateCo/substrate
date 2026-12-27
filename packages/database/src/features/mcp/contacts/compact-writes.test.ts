import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { entities, messageEntityReferences } from "../../../schema";
import { detail, dmToolsFixture } from "../../../testing/agent-work/mcp";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { readObjectExtensions } from "../../objects/extensions/repository";
import { changeObjectFieldAvailability } from "../../objects/field-availability";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

for (const { kind, create, update } of [
  { kind: "contact", create: "create_contacts", update: "update_contacts" },
  { kind: "company", create: "create_companies", update: "update_companies" },
] as const) {
  test(`compact ${kind} writes preserve order, sources, extensions, rollback and replay checks`, async () => {
    const { call } = await dmToolsFixture(f);
    const { reply } = await contextConversation(f);
    const ctx = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const field = columnDefinition.parse({ id: crypto.randomUUID(), name: "Region", type: "text" });
    await provisionExtensionFields(ctx, {
      objectKey: kind,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [field],
    });
    const input = {
      requestId: crypto.randomUUID(),
      returning: "ids",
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
    const ids = created.recordIds!;
    expect(created).toEqual({ records: [], recordIds: [expect.any(String), expect.any(String)] });
    expect(new Set(ids).size).toBe(2);
    for (const [index, recordId] of ids.entries()) {
      const read = await call("get_records", { recordId, includeMetadata: true });
      expect(read.metadata?.extensions?.values).toEqual({
        [field.id]: index === 0 ? "First" : "Second",
      });
      if (kind === "company")
        expect(detail("company", read).record.company.name).toBe(index === 0 ? "First" : "Second");
      else
        expect(detail("contact", read).record.profile.displayName).toBe(
          index === 0 ? "First" : "Second",
        );
      const references = await f.db
        .select()
        .from(messageEntityReferences)
        .where(eq(messageEntityReferences.entityId, recordId));
      expect(references.map(({ messageId, purpose }) => ({ messageId, purpose }))).toEqual(
        expect.arrayContaining([
          { messageId: reply.id, purpose: "source" },
          { messageId: reply.id, purpose: "association" },
        ]),
      );
    }
    expect(await call(create, input)).toEqual(created);
    const changes = {
      ...(kind === "company" ? { summary: "Changed" } : { notes: "Changed" }),
      extensions: { expectedSchemaVersion: 1, expectedVersion: 1, set: { [field.id]: "West" } },
    };
    const failed = {
      requestId: crypto.randomUUID(),
      returning: "ids",
      updates: [
        { recordId: ids[1]!, changes },
        {
          recordId: ids[0]!,
          changes: { ...changes, extensions: { ...changes.extensions, expectedVersion: 0 } },
        },
      ],
    };
    expect(await rejection(call(update, failed))).toBeInstanceOf(ConflictError);
    expect(await readObjectExtensions(ctx, { objectKey: kind, entityId: ids[1]! })).toMatchObject({
      version: 1,
      values: { [field.id]: "Second" },
    });
    const patch: WorkspaceApiRequest["input"] = {
      requestId: failed.requestId,
      returning: "ids",
      recordIds: [...ids].reverse(),
      changes,
    };
    const updated = await call(update, patch);
    expect(updated).toEqual({ records: [], recordIds: [...ids].reverse() });
    expect(await call(update, patch)).toEqual(updated);
    for (const entityId of ids)
      expect(await readObjectExtensions(ctx, { objectKey: kind, entityId })).toMatchObject({
        version: 2,
        values: { [field.id]: "West" },
      });
    await changeObjectFieldAvailability(ctx, {
      objectKey: kind,
      fieldId: field.id,
      action: "retire",
      expectedSchemaVersion: 1,
    });
    expect(await rejection(call(create, input))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(call(update, patch))).toBeInstanceOf(AccessDeniedError);
  });

  test(`compact ${kind} replay checks every created and updated record`, async () => {
    const { call } = await dmToolsFixture(f);
    const input = {
      requestId: crypto.randomUUID(),
      returning: "ids",
      records: ["First", "Second"].map((name): WorkspaceApiRequest["input"] =>
        kind === "company" ? { name } : { displayName: name },
      ),
    };
    const created = await call(create, input);
    const patch: WorkspaceApiRequest["input"] = {
      requestId: crypto.randomUUID(),
      returning: "ids",
      recordIds: created.recordIds!,
      changes: kind === "company" ? { summary: "Changed" } : { notes: "Changed" },
    };
    const updated = await call(update, patch);
    expect(await call(update, patch)).toEqual(updated);
    await f.db
      .update(entities)
      .set({ deletedAt: new Date() })
      .where(eq(entities.entityId, created.recordIds![1]!));
    expect(await rejection(call(create, input))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(call(update, patch))).toBeInstanceOf(AccessDeniedError);
  });
}

test("compact contact updates keep ordered nested edits and replay without duplicate detail writes", async () => {
  const { call } = await dmToolsFixture(f);
  const companies = await call("create_companies", {
    requestId: crypto.randomUUID(),
    returning: "ids",
    records: [{ name: "Old" }, { name: "New" }],
  });
  const oldCompany = companies.recordIds![0]!;
  const newCompany = companies.recordIds![1]!;
  const created = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    returning: "ids",
    records: [{ displayName: "Ada", email: "ada@example.test", companyEntityId: oldCompany }],
  });
  const recordId = created.recordIds![0]!;
  const input: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    returning: "ids",
    updates: [
      {
        recordId,
        changes: {
          notes: "Keep",
          details: [
            { action: "addUrl", url: "https://example.test" },
            { action: "addAddress", city: "Lisbon" },
          ],
          affiliations: [
            { action: "removeAffiliation", companyEntityId: oldCompany },
            { action: "setAffiliation", companyEntityId: newCompany, title: "Engineer" },
            { action: "setAffiliation", companyEntityId: newCompany, title: "Lead" },
          ],
        },
      },
    ],
  };
  const updated = await call("update_contacts", input);
  expect(updated).toEqual({ records: [], recordIds: [recordId] });
  expect(await call("update_contacts", input)).toEqual(updated);
  expect(detail("contact", await call("get_records", { recordId })).record).toMatchObject({
    profile: { notes: "Keep" },
    identifiers: [{ value: "ada@example.test" }],
    urls: [{ url: "https://example.test" }],
    addresses: [{ city: "Lisbon" }],
    affiliations: [{ affiliation: { companyEntityId: newCompany, title: "Lead" } }],
  });
});
