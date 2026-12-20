import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { columnDefinition } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { entities, messageEntityReferences, messagingMessages } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions, readObjectExtensions } from "../../objects/extensions/repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { fixture } = executionFixture(f);
const context = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
const names = {
  company: {
    create: "create_company",
    update: "update_company",
    list: "list_companies",
    discover: "list_companies",
  },
  contact: {
    create: "create_contact",
    update: "update_contact",
    list: "list_contacts",
    discover: "list_contacts",
  },
  deal: {
    create: "create_crm_deal",
    update: "update_crm_deal",
    list: "list_crm_records",
    discover: "get_crm_setup",
  },
} as const;

for (const kind of ["company", "contact", "deal"] as const) {
  async function tools() {
    const execution = await fixture();
    const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Region", type: "text" });
    const score = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Score",
      type: "number",
    });
    const reference = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Related",
      type: "record",
      types: ["company"],
    });
    await provisionExtensionFields(context(), {
      objectKey: kind,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [text, score, reference],
    });
    const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
    const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
    const defaults: Record<typeof kind, WorkspaceApiRequest["input"]> = {
      company: { name: "Company", summary: "Keep" },
      contact: { displayName: "Contact", notes: "Keep" },
      deal: {
        title: "Deal",
        summary: "Keep",
        companyEntityId: company.entityId,
        stageId: stage!.id,
      },
    };
    const create = (input: WorkspaceApiRequest["input"] = {}) =>
      execution.call(names[kind].create, {
        requestId: crypto.randomUUID(),
        ...defaults[kind],
        ...input,
      });
    const update = (entityId: string, input: WorkspaceApiRequest["input"]) => {
      const fields: WorkspaceApiRequest["input"] = {
        requestId: crypto.randomUUID(),
        entityId,
        ...input,
      };
      if (kind === "deal" && fields.expectedVersion === undefined) fields.expectedVersion = 1;
      return execution.call(names[kind].update, fields);
    };
    const read = (entityId: string) =>
      readObjectExtensions(context(), { objectKey: kind, entityId });
    const native = (entityId: string) => {
      const repositories = f.forActor(f.alice);
      switch (kind) {
        case "company":
          return repositories.companies.getCompany(entityId);
        case "contact":
          return repositories.contacts.getContact(entityId);
        case "deal":
          return repositories.crm.getDeal(entityId);
      }
    };
    return { ...execution, create, update, read, native, text, score, reference, company };
  }

  test(`${kind} scalar extensions preserve native fields, patch, clear and replay`, async () => {
    const { create, update, read, native, call, text, score } = await tools();
    const discovery = await call(names[kind].discover, { includeMetadata: true });
    expect(discovery.metadata?.extensions).toEqual({
      schemaVersion: 1,
      fields: expect.arrayContaining([text, score]),
    });
    expect(discovery.metadata?.extensions.fields).toHaveLength(2);
    const input = {
      requestId: crypto.randomUUID(),
      extensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 0,
        set: { [text.id]: "North", [score.id]: 3 },
      },
    };
    const created = await create(input);
    const id = created.record.entityId;
    const metadata = (await call("get_record", { recordId: id, includeMetadata: true })).metadata;
    expect(metadata?.extensions).toMatchObject({
      schemaVersion: 1,
      version: 1,
      values: { [text.id]: "North", [score.id]: 3 },
    });
    expect(created.extensions).toEqual({
      schemaVersion: 1,
      version: 1,
      values: { [text.id]: "North", [score.id]: 3 },
    });
    expect(await create(input)).toEqual(created);
    const before = await native(id);
    const patch = {
      requestId: crypto.randomUUID(),
      extensions: { expectedSchemaVersion: 1, expectedVersion: 1, set: { [score.id]: 4 } },
    };
    const updated = await update(id, patch);
    expect<unknown>(updated.record).toEqual(created.record);
    expect(updated.extensions).toEqual({
      schemaVersion: 1,
      version: 2,
      values: { [text.id]: "North", [score.id]: 4 },
    });
    expect(await update(id, patch)).toEqual(updated);
    expect(await create(input)).toEqual(created);
    const cleared = await update(id, {
      extensions: { expectedSchemaVersion: 1, expectedVersion: 2, clear: [text.id] },
    });
    expect(cleared.extensions?.values).toEqual({ [score.id]: 4 });
    expect(await native(id)).toEqual(before);
    expect((await read(id)).version).toBe(3);
    expect(await create()).not.toHaveProperty("extensions");
    expect(await update(id, {})).not.toHaveProperty("extensions");
  });

  test(`${kind} invalid scalar and stale revisions roll back native writes and activity`, async () => {
    const { create, update, read, native, call, text, score, reference } = await tools();
    const created = await create({
      extensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [text.id]: "Keep" } },
    });
    const id = created.record.entityId;
    const before = await native(id);
    const activity = await call("list_activity", { recordId: id });
    const patches: WorkspaceApiRequest["input"][] = [
      { expectedSchemaVersion: 2, expectedVersion: 1 },
      { expectedSchemaVersion: 1, expectedVersion: 0 },
      { expectedSchemaVersion: 1, expectedVersion: 1, set: { [score.id]: "Invalid" } },
    ];
    for (const fieldId of [reference.id, f.alice, crypto.randomUUID()])
      patches.push(
        { expectedSchemaVersion: 1, expectedVersion: 1, set: { [fieldId]: [f.alice] } },
        { expectedSchemaVersion: 1, expectedVersion: 1, clear: [fieldId] },
      );
    const changes: Record<typeof kind, WorkspaceApiRequest["input"]> = {
      company: { name: "Must roll back" },
      contact: { displayName: "Must roll back" },
      deal: { title: "Must roll back", outcome: "won" },
    };
    for (const patch of patches) {
      expect(
        await rejection(
          update(id, {
            ...changes[kind],
            extensions: patch,
          }),
        ),
      ).toBeInstanceOf(
        patch.expectedSchemaVersion !== 1 || patch.expectedVersion !== 1
          ? ConflictError
          : ValidationError,
      );
    }
    expect(await native(id)).toEqual(before);
    expect(await call("list_activity", { recordId: id })).toEqual(activity);
    expect(await read(id)).toMatchObject({ version: 1, values: { [text.id]: "Keep" } });
    const list = () => call(names[kind].list, kind === "deal" ? { kind: "deal" } : {});
    const listed = await list();
    for (const versions of [
      { expectedSchemaVersion: 2, expectedVersion: 0 },
      { expectedSchemaVersion: 1, expectedVersion: 1 },
    ])
      expect(
        await rejection(
          create({
            extensions: { ...versions, set: { [text.id]: "Must not exist" } },
          }),
        ),
      ).toBeInstanceOf(ConflictError);
    expect(await list()).toEqual(listed);
  });

  test(`${kind} scalar writes hide existing references and enforce access on replay and archive`, async () => {
    const { create, update, read, text, reference, company } = await tools();
    const created = await create();
    const id = created.record.entityId;
    await patchObjectExtensions(context(), {
      objectKey: kind,
      entityId: id,
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [reference.id]: [company.entityId] },
    });
    const input = {
      requestId: crypto.randomUUID(),
      extensions: { expectedSchemaVersion: 1, expectedVersion: 1, set: { [text.id]: "Scalar" } },
    };
    const saved = await update(id, input);
    expect(saved.extensions?.values).toEqual({ [text.id]: "Scalar" });
    expect((await read(id)).values).toMatchObject({
      [reference.id]: [{ entityId: company.entityId }],
    });
    await f.db.update(entities).set({ archivedAt: new Date() }).where(eq(entities.entityId, id));
    expect(
      await rejection(
        update(id, {
          ...input,
          requestId: crypto.randomUUID(),
          extensions: { ...input.extensions, expectedVersion: 2 },
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect((await read(id)).version).toBe(2);
    await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, id));
    expect(await rejection(update(id, input))).toBeInstanceOf(AccessDeniedError);
    const outsider = f.forActor(f.outsider, f.orgB);
    const foreign = await outsider.companies.createCompany({ name: "Foreign" });
    let foreignId = foreign.entityId;
    if (kind === "contact")
      foreignId = (await outsider.contacts.createContact({ displayName: "Foreign" })).entityId;
    if (kind === "deal") {
      const [stage] = await outsider.crm.ensurePipeline();
      foreignId = (
        await outsider.crm.createDeal({
          title: "Foreign",
          stageId: stage!.id,
          companyEntityId: foreign.entityId,
        })
      ).entityId;
    }
    expect(
      await rejection(update(foreignId, { ...input, requestId: crypto.randomUUID() })),
    ).toBeInstanceOf(AccessDeniedError);
  });

  test(`${kind} source creation and extensions commit together and replay checks source access`, async () => {
    const { create, call, text, actor } = await tools();
    const { reply } = await contextConversation(f);
    const input = {
      requestId: crypto.randomUUID(),
      sourceMessageId: reply.id,
      associate: true,
      extensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 1,
        set: { [text.id]: "From source" },
      },
    };
    const before = await f.db.select().from(messageEntityReferences);
    expect(await rejection(create(input))).toBeInstanceOf(ConflictError);
    expect(await f.db.select().from(messageEntityReferences)).toEqual(before);
    const valid = { ...input, extensions: { ...input.extensions, expectedVersion: 0 } };
    const created = await create(valid);
    expect(created.extensions?.values).toEqual({ [text.id]: "From source" });
    expect(await create(valid)).toEqual(created);
    const refs = await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.entityId, created.record.entityId));
    expect(refs.map(({ purpose }) => purpose).toSorted()).toEqual(["association", "source"]);
    expect(
      refs.every(
        (row) => row.messageId === reply.id && row.createdByActorEntityId === actor.entityId,
      ),
    ).toBe(true);
    await f.db
      .update(messagingMessages)
      .set({ deletedAt: new Date(), body: "" })
      .where(eq(messagingMessages.id, reply.id));
    expect(await rejection(create(valid))).toBeInstanceOf(AccessDeniedError);
    expect((await call("get_record", { recordId: created.record.entityId })).recordId).toBe(
      created.record.entityId,
    );
  });
}
