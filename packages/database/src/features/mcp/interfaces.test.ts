import { organizationApps } from "../../core/apps/schema";
import { entityGrants } from "../../core/permissions/schema";
import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../../errors";
import { entities, messageEntityReferences, messagingParticipants } from "../../schema";
import { ownerAgentWork } from "../../testing/agent-work/agent-work";
import { detail, dmToolsFixture } from "../../testing/agent-work/mcp";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const staticDefinition = { sources: [], root: { type: "Text", props: { text: "Synthetic plan" } } };

test("Interface batches use one atomic request and preserve sparse versioned edits", async () => {
  const x = await dmToolsFixture(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: ["First", "Second"].map((name) => ({
      name,
      description: "Preserve me",
      definition: staticDefinition,
    })),
  };
  const created = await x.call("create_interfaces", input);
  expect("interfaceId" in created).toBe(false);
  expect(created.records!.map((record) => record.detail.name)).toEqual(["First", "Second"]);
  expect(await x.call("create_interfaces", input)).toEqual(created);
  expect((await x.call("list_interfaces", {})).items).toHaveLength(2);
  expect(
    await rejection(
      x.call("create_interfaces", {
        ...input,
        records: [{ ...input.records[0]!, name: "Different" }],
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  const update = {
    requestId: crypto.randomUUID(),
    updates: created.records!.map(({ recordId, detail }) => ({
      interfaceId: recordId,
      expectedVersion: detail.version,
      name: `${detail.name} revised`,
    })),
  };
  const changed = await x.call("update_interfaces", update);
  expect(
    changed.records!.map(({ detail: record }) => ({
      name: record.name,
      version: record.version,
      description: record.description,
      definition: record.definition,
    })),
  ).toEqual(
    ["First revised", "Second revised"].map((name) => ({
      name,
      version: 2,
      description: "Preserve me",
      definition: created.records![0]!.detail.definition,
    })),
  );
  expect(await x.call("update_interfaces", update)).toEqual(changed);
  expect(
    await rejection(
      x.call("update_interfaces", {
        requestId: crypto.randomUUID(),
        updates: update.updates.map((item, index) => ({
          ...item,
          expectedVersion: index === 0 ? 2 : 1,
          name: "Must roll back",
        })),
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  for (const record of changed.records!)
    expect(
      detail(
        "interface",
        await x.call("get_records", {
          recordId: record.recordId,
        }),
      ),
    ).toEqual(record.detail);
});

test("compact Interface writes return stable version receipts and preserve omitted design", async () => {
  const x = await dmToolsFixture(f);
  const create = {
    requestId: crypto.randomUUID(),
    records: [{ name: "Plan", definition: staticDefinition }],
    returning: "ids" as const,
  };
  const created = await x.call("create_interfaces", create);
  expect(created).toEqual({
    records: [],
    recordIds: [expect.any(String)],
    versions: [{ recordId: created.recordIds![0]!, version: 1 }],
  });
  expect(await x.call("create_interfaces", create)).toEqual(created);
  const interfaceId = created.recordIds![0]!;
  const before = detail("interface", await x.call("get_records", { recordId: interfaceId }));
  const update = {
    requestId: crypto.randomUUID(),
    interfaceId,
    expectedVersion: 1,
    name: "Renamed",
    returning: "ids",
  } as const;
  const changed = await x.call("update_interfaces", update);
  expect(changed).toEqual({
    records: [],
    recordIds: [interfaceId],
    versions: [{ recordId: interfaceId, version: 2 }],
  });
  expect(await x.call("update_interfaces", update)).toEqual(changed);
  expect(detail("interface", await x.call("get_records", { recordId: interfaceId }))).toMatchObject(
    {
      name: "Renamed",
      version: 2,
      definition: before.definition,
    },
  );
});

test("Interface batch source failures roll back earlier creations and revoked sources block replay", async () => {
  const x = await dmToolsFixture(f);
  const s = await source(f.bob);
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      { name: "Static first", definition: staticDefinition },
      { name: "Source second", definition: { ...staticDefinition, sources: [s.declaration] } },
    ],
  };
  expect(await rejection(x.call("create_interfaces", input))).toBeInstanceOf(AccessDeniedError);
  expect((await x.call("list_interfaces", {})).items).toHaveLength(0);
  await f.forActor(f.bob).permissions.grant({
    entityId: s.table.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const created = await x.call("create_interfaces", input);
  const update = {
    requestId: crypto.randomUUID(),
    updates: created.records!.map(({ recordId, detail }) => ({
      interfaceId: recordId,
      expectedVersion: 1,
      name: `${detail.name} revised`,
    })),
  };
  await x.call("update_interfaces", update);
  await f.forActor(f.bob).permissions.revoke({
    entityId: s.table.entityId,
    actorEntityId: f.alice,
  });
  expect(await rejection(x.call("create_interfaces", input))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(x.call("update_interfaces", update))).toBeInstanceOf(AccessDeniedError);
});

async function source(owner = f.alice) {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true })
    .onConflictDoNothing();
  const columnId = crypto.randomUUID();
  const table = await f.forActor(owner).tables.create({
    requestId: crypto.randomUUID(),
    name: "Private bookings",
    columns: [{ id: columnId, name: "Guest", type: "text", multiline: false }],
  });
  return {
    table,
    declaration: { key: "bookings", tableId: table.entityId, columns: [columnId], optional: false },
  };
}

test("Interface tools create private records with provenance, replay and sparse versioned updates", async () => {
  const x = await dmToolsFixture(f);
  const { reply } = await contextConversation(f);
  const input = {
    requestId: crypto.randomUUID(),
    name: "Dinner plan",
    description: "Keep this description",
    definition: staticDefinition,
    sourceMessageId: reply.id,
  };
  const created = await x.call("create_interfaces", input);
  expect(created.version).toBe(1);
  expect(await x.call("create_interfaces", input)).toEqual(created);
  expect((await x.call("list_interfaces", { query: "DINNER" })).items).toEqual([
    expect.objectContaining({ interfaceId: created.interfaceId }),
  ]);
  expect(await f.forActor(f.bob).interfaces.list()).toEqual([]);
  expect(
    await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.entityId, created.interfaceId)),
  ).toContainEqual(expect.objectContaining({ messageId: reply.id, purpose: "source" }));
  expect(
    (await f.db.select().from(entities).where(eq(entities.entityId, created.interfaceId)))[0]!
      .originTurnId,
  ).not.toBeNull();
  const change = {
    requestId: crypto.randomUUID(),
    interfaceId: created.interfaceId,
    expectedVersion: 1,
    name: "Renamed plan",
  };
  const updated = await x.call("update_interfaces", change);
  expect(updated).toMatchObject({
    name: "Renamed plan",
    description: created.description,
    definition: created.definition,
    version: 2,
  });
  expect(await x.call("update_interfaces", change)).toEqual(updated);
  expect(
    await rejection(
      x.call("update_interfaces", { ...change, requestId: crypto.randomUUID(), name: "Stale" }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    detail("interface", await x.call("get_records", { recordId: created.interfaceId })),
  ).toEqual(updated);
  expect(await rejection(x.call("get_records", { recordId: crypto.randomUUID() }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

for (const optional of [false, true]) {
  test(`Interface source reads and metadata-only write replay reject revoked ${optional ? "optional" : "required"} source access`, async () => {
    const x = await dmToolsFixture(f);
    const s = await source(f.bob);
    await f
      .forActor(f.bob)
      .permissions.grant({ entityId: s.table.entityId, actorEntityId: f.alice, level: "view" });
    const input = {
      requestId: crypto.randomUUID(),
      name: "Plan",
      definition: { ...staticDefinition, sources: [{ ...s.declaration, optional }] },
    };
    const created = await x.call("create_interfaces", input);
    const update = {
      requestId: crypto.randomUUID(),
      interfaceId: created.interfaceId,
      expectedVersion: 1,
      name: "Saved metadata",
    };
    await x.call("update_interfaces", update);
    const preview = () => x.call("preview_interface", { interfaceId: created.interfaceId });
    expect(await preview()).toMatchObject({ total: 1, counts: { Text: 1 } });
    await f
      .forActor(f.bob)
      .permissions.revoke({ entityId: s.table.entityId, actorEntityId: f.alice });
    expect(await rejection(preview())).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(x.call("get_records", { recordId: created.interfaceId })),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(x.call("create_interfaces", input))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(x.call("update_interfaces", update))).toBeInstanceOf(AccessDeniedError);
  });
}

test("Interface source authoring rejects inaccessible tables and replay honors disabled source apps", async () => {
  const x = await dmToolsFixture(f);
  const hidden = await source(f.bob);
  expect(
    await rejection(
      x.call("create_interfaces", {
        requestId: crypto.randomUUID(),
        name: "Hidden",
        definition: { ...staticDefinition, sources: [hidden.declaration] },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const s = await source();
  const input = {
    requestId: crypto.randomUUID(),
    name: "Plan",
    definition: { ...staticDefinition, sources: [s.declaration] },
  };
  const created = await x.call("create_interfaces", input);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await rejection(x.call("create_interfaces", input))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(x.call("get_records", { recordId: created.interfaceId }))).toBeInstanceOf(
    AppDisabledError,
  );
  expect((await x.call("list_interfaces", {})).items).toHaveLength(1);
});

test("Interface create replay requires current source-message access", async () => {
  const x = await dmToolsFixture(f);
  const { reply, conversation } = await contextConversation(f);
  const input = {
    requestId: crypto.randomUUID(),
    name: "Sourced plan",
    definition: staticDefinition,
    sourceMessageId: reply.id,
  };
  await x.call("create_interfaces", input);
  await f.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(messagingParticipants.actorEntityId, f.alice),
      ),
    );
  expect(await rejection(x.call("create_interfaces", input))).toBeInstanceOf(AccessDeniedError);
});

test("Interface sharing reports dependencies without source grants, then shares and revokes", async () => {
  const x = await dmToolsFixture(f);
  const s = await source();
  const created = await x.call("create_interfaces", {
    requestId: crypto.randomUUID(),
    name: "Plan",
    definition: { ...staticDefinition, sources: [s.declaration] },
  });
  const input = {
    requestId: crypto.randomUUID(),
    recordId: created.interfaceId,
    actorId: f.bob,
    level: "view",
  };
  const invalid = { recordId: created.interfaceId, actorId: f.bob, level: "comment" };
  for (const change of [invalid, { updates: [invalid] }])
    expect(
      await rejection(x.call("share_records", { requestId: crypto.randomUUID(), ...change })),
    ).toBeInstanceOf(ValidationError);
  const blocked = await x.call("share_records", input);
  expect(blocked).toMatchObject({
    shared: false,
    review: {
      ready: false,
      missing: [{ tableId: s.table.entityId, name: s.table.name, optional: false, canGrant: true }],
    },
  });
  expect(await f.forActor(f.bob).interfaces.list()).toEqual([]);
  expect(await rejection(f.forActor(f.bob).tables.get(s.table.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await x.call("share_records", {
    requestId: crypto.randomUUID(),
    recordId: s.table.entityId,
    actorId: f.bob,
    level: "view",
  });
  expect(await x.call("share_records", { ...input, requestId: crypto.randomUUID() })).toMatchObject(
    {
      shared: true,
      review: { ready: true, missing: [] },
    },
  );
  expect(await f.forActor(f.bob).interfaces.list()).toHaveLength(1);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(
    await x.call("share_records", { ...input, requestId: crypto.randomUUID(), level: null }),
  ).toMatchObject({ shared: true, level: null });
  expect(await f.forActor(f.bob).interfaces.list()).toEqual([]);
});

test("Interface optional source sharing reports limitations and never grants a source table", async () => {
  const x = await dmToolsFixture(f);
  const s = await source();
  const created = await x.call("create_interfaces", {
    requestId: crypto.randomUUID(),
    name: "Limited view",
    definition: { ...staticDefinition, sources: [{ ...s.declaration, optional: true }] },
  });
  const input = {
    requestId: crypto.randomUUID(),
    recordId: created.interfaceId,
    actorId: f.bob,
    level: "view",
  };
  const shared = await x.call("share_records", input);
  expect(shared).toMatchObject({
    shared: true,
    review: { ready: true, missing: [{ tableId: s.table.entityId, optional: true }] },
  });
  expect(await x.call("share_records", input)).toEqual(shared);
  expect(
    await f.db
      .select()
      .from(entityGrants)
      .where(
        and(eq(entityGrants.entityId, s.table.entityId), eq(entityGrants.actorEntityId, f.bob)),
      ),
  ).toEqual([]);
  expect(await f.forActor(f.bob).interfaces.list()).toHaveLength(1);
});

test("Interface sharing rejects agent and cross-workspace recipients before reporting source limitations", async () => {
  const x = await dmToolsFixture(f);
  const s = await source();
  const created = await x.call("create_interfaces", {
    requestId: crypto.randomUUID(),
    name: "Private plan",
    definition: { ...staticDefinition, sources: [s.declaration] },
  });
  for (const actorId of [x.agent.actorId, f.outsider])
    expect(
      await rejection(
        x.call("share_records", {
          requestId: crypto.randomUUID(),
          recordId: created.interfaceId,
          actorId,
          level: "view",
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  expect(
    await f.db.select().from(entityGrants).where(eq(entityGrants.entityId, created.interfaceId)),
  ).toHaveLength(1);
});

test("Interface sharing review redacts source identity after the author loses access", async () => {
  const x = await dmToolsFixture(f);
  const s = await source(f.bob);
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: s.table.entityId, actorEntityId: f.alice, level: "view" });
  const created = await x.call("create_interfaces", {
    requestId: crypto.randomUUID(),
    name: "Private plan",
    definition: { ...staticDefinition, sources: [s.declaration] },
  });
  await f
    .forActor(f.bob)
    .permissions.revoke({ entityId: s.table.entityId, actorEntityId: f.alice });
  const result = await x.call("share_records", {
    requestId: crypto.randomUUID(),
    recordId: created.interfaceId,
    actorId: f.bob,
    level: "view",
  });
  expect(result).toMatchObject({
    shared: false,
    review: {
      ready: false,
      missing: [{ tableId: null, name: null, optional: false, canGrant: false }],
    },
  });
  const serialized = JSON.stringify(result);
  expect(serialized).not.toContain(s.table.entityId);
  expect(serialized).not.toContain(s.table.name);
});

test("generic Interface archive, restore and approved delete dispatch to the domain", async () => {
  const x = await dmToolsFixture(f);
  const created = await x.call("create_interfaces", {
    requestId: crypto.randomUUID(),
    name: "Disposable plan",
    definition: staticDefinition,
  });
  for (const archived of [true, false, true]) {
    await x.call("archive_records", {
      requestId: crypto.randomUUID(),
      recordIds: [created.interfaceId],
      archived,
    });
    expect((await x.call("get_records", { recordId: created.interfaceId })).archived).toBe(
      archived,
    );
  }
  const pending = await x.pending("delete_records", {
    requestId: crypto.randomUUID(),
    recordType: "interface",
    recordIds: [created.interfaceId],
  });
  expect(
    (await (await ownerAgentWork(f.db, x.owner)).approveProposal(pending)).result.outcome.status,
  ).toBe("executed");
  expect((await x.call("list_interfaces", {})).items).toEqual([]);
});

test("preview checks declared source access before rendering, even for static content", async () => {
  const x = await dmToolsFixture(f);
  const s = await source(f.bob);
  const definition = { ...staticDefinition, sources: [s.declaration] };
  expect(await rejection(x.call("preview_interface", { definition }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await x.call("describe_interface_components", { query: "Tabs" })).toMatchObject({
    components: [{ name: "Tabs", children: "TabPanel" }],
  });
  expect(await x.call("preview_interface", { definition: staticDefinition })).toEqual({
    total: 1,
    counts: { Text: 1 },
    issues: [],
  });
});
