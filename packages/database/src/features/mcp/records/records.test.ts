import { recordTypesWith } from "@substrate/contracts/records";
import { createTable, mutateRows } from "@substrate/contracts/tables/input";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import { permissionRepository } from "../../../core/permissions/repository";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../errors";
import { entityGrants } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail, dmToolsFixture, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { tablesRepository } from "../../tables/repository";
import { tableRowReferences } from "../../tables/schema";
import { mcpRecordTools } from "./records";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ownerContext = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

test.each(["file", "file_folder"] as const)(
  "share_records uses the %s sharing activity and notification path",
  async (type) => {
    const fixture = await mcpFixture(f);
    const turn = dmTurn(fixture.dm.id);
    const record = await recordFixtures[type](ownerContext());
    const bob = await f.forSession("bob");
    const share = (level: "edit" | "view" | null) =>
      fixture.call(
        "share_records",
        {
          requestId: crypto.randomUUID(),
          recordId: record.entityId,
          actorId: f.bob,
          level,
        },
        turn,
      );
    await share("edit");
    await share("edit");
    await share("view");
    expect((await bob.feed.list()).map((item) => item.kind)).toEqual([
      "access_changed",
      "access_granted",
    ]);
    expect(await f.accessLevel(f.bob, record.entityId)).toBe("view");
    await share(null);
    expect((await bob.feed.list()).map((item) => item.kind)).toEqual([
      "access_removed",
      "access_changed",
      "access_granted",
    ]);
    expect(
      (await f.forActor(f.alice).activity.list(record.entityId)).items.map((item) => item.action),
    ).toEqual(["unshared", "shared", "shared", "created"]);
    expect(await rejection(f.accessLevel(f.bob, record.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
  },
);

test("generic record reads and archive actions use a channel's shared identity", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const channel = await fixture.alice.createConversation({ kind: "channel", name: "Launch" });
  expect(await fixture.call("get_records", { recordId: channel.id }, turn)).toMatchObject({
    recordId: channel.id,
    type: "channel",
    title: "Launch",
    detail: { conversationId: channel.id, ownerUserId: "alice", private: false },
  });
  for (const archived of [true, false]) {
    expect(
      await fixture.call(
        "archive_records",
        {
          requestId: crypto.randomUUID(),
          recordIds: [channel.id],
          archived,
        },
        turn,
      ),
    ).toEqual({ recordIds: [channel.id], archived });
    expect((await fixture.alice.listConversations()).some((row) => row.id === channel.id)).toBe(
      !archived,
    );
    expect(
      (await fixture.call("list_conversations", {}, turn)).items.some(
        (row) => row.id === channel.id,
      ),
    ).toBe(!archived);
    expect(
      (await fixture.call("list_conversations", { state: "archived" }, turn)).items.some(
        (row) => row.id === channel.id,
      ),
    ).toBe(archived);
  }
});

test.each(["file_folder"] as const)(
  "get_records of a %s checks its access once in get_records and once in the domain read",
  async (recordType) => {
    const made = await recordFixtures[recordType](ownerContext());
    const tracked = recordQueries();
    const ctx = new RepositoryContext(tracked.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const record = await mcpRecordTools(ctx, { userId: "alice", organizationId: f.orgA }).get({
      recordId: made.entityId,
    });
    expect([record.type, record.title]).toEqual([recordType, made.title]);
    const probes = tracked.queries.filter((query) => query.includes('"entities"."access_version"'));
    expect(probes).toHaveLength(2);
  },
);

test("get_records reuses authorized container archive state without extra archive queries", async () => {
  const task = await recordFixtures.task(ownerContext());
  const { entity } = await ownerContext().requireAccess(task.entityId, "view");
  const projectId = entity.accessEntityId;
  for (const [projectArchived, taskArchived] of [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ] as const) {
    for (const [entityId, archived] of [
      [projectId, projectArchived],
      [task.entityId, taskArchived],
    ] as const)
      await f.db
        .update(entities)
        .set({ archivedAt: archived ? new Date() : null })
        .where(eq(entities.entityId, entityId));
    for (const recordId of [projectId, task.entityId]) {
      const tracked = recordQueries();
      const ctx = new RepositoryContext(tracked.db, ownerContext().scope);
      const record = await mcpRecordTools(ctx, { userId: "alice", organizationId: f.orgA }).get({
        recordId,
      });
      expect(record).toMatchObject({
        recordId,
        type: recordId === projectId ? "project" : "task",
        location: recordId === projectId ? null : projectId,
        archived: projectArchived || (recordId === task.entityId && taskArchived),
      });
      expect(
        tracked.queries.filter(
          (query) =>
            selectsFrom(query, "entities") && query.startsWith('select "archived_at" from'),
        ),
      ).toHaveLength(0);
    }
  }
});

async function deletionState(id: string) {
  const [row] = await f.db
    .select({ version: entities.accessVersion, deletedAt: entities.deletedAt })
    .from(entities)
    .where(eq(entities.entityId, id));
  return row!;
}

test.each(["table", "interface", "file", "file_folder"] as const)(
  "deleting one %s root claims its container only in the domain delete",
  async (recordType) => {
    const fixture = await mcpFixture(f);
    const { entityId } = await recordFixtures[recordType](ownerContext());
    if (recordType === "table" || recordType === "interface") {
      const error = await rejection(
        fixture.pending(
          "delete_records",
          { requestId: crypto.randomUUID(), recordType, recordIds: [entityId] },
          dmTurn(fixture.dm.id),
        ),
      );
      expect(error).toBeInstanceOf(ValidationError);
      expect(error.message).toBe(`Archive the ${recordType} first.`);
      await fixture.call(
        "archive_records",
        { requestId: crypto.randomUUID(), recordIds: [entityId], archived: true },
        dmTurn(fixture.dm.id),
      );
    }
    const before = await deletionState(entityId);
    const proposalId = await fixture.pending(
      "delete_records",
      { requestId: crypto.randomUUID(), recordType, recordIds: [entityId] },
      dmTurn(fixture.dm.id),
    );
    const pending = await deletionState(entityId);
    const work = await ownerAgentWork(f.db, fixture.owner);
    expect((await work.approveProposal(proposalId)).result.outcome.status).toBe("executed");
    const after = await deletionState(entityId);
    expect(after.deletedAt).not.toBeNull();
    expect([pending.version - before.version, after.version - before.version]).toEqual([0, 1]);
  },
);

test.each(["file", "file_folder"] as const)(
  "a %s batch waits for approval and deletes every selected record",
  async (recordType) => {
    const fixture = await mcpFixture(f);
    const turn = dmTurn(fixture.dm.id);
    const first = await recordFixtures[recordType](ownerContext());
    const second = await recordFixtures[recordType](ownerContext());
    const recordIds = [first.entityId, second.entityId];
    const before = await deletionState(first.entityId);
    const proposalId = await fixture.pending(
      "delete_records",
      {
        requestId: crypto.randomUUID(),
        recordType,
        recordIds,
      },
      turn,
    );
    for (const recordId of recordIds)
      expect((await fixture.call("get_records", { recordId }, turn)).recordId).toBe(recordId);
    const work = await ownerAgentWork(f.db, fixture.owner);
    expect((await work.approveProposal(proposalId)).result.outcome).toMatchObject({
      status: "executed",
      result: { deleted: true, recordType, recordIds },
    });
    // Both proposal checks claim the batch in container order, then the domain claims each root.
    expect((await deletionState(first.entityId)).version - before.version).toBe(3);
    for (const recordId of recordIds)
      expect(await rejection(fixture.call("get_records", { recordId }, turn))).toBeInstanceOf(
        AccessDeniedError,
      );
  },
);

test.each(["file_folder"] as const)(
  "a %s deletion needs owner access, not edit access",
  async (recordType) => {
    const fixture = await mcpFixture(f);
    const turn = dmTurn(fixture.dm.id);
    const bob = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.bob,
      userId: "bob",
    });
    const made = await recordFixtures[recordType](bob);
    await f.db.insert(entityGrants).values({
      organizationId: f.orgA,
      entityId: made.entityId,
      actorEntityId: f.alice,
      level: "edit",
    });
    expect(
      await rejection(
        fixture.pending(
          "delete_records",
          { requestId: crypto.randomUUID(), recordType, recordIds: [made.entityId] },
          turn,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect((await fixture.call("get_records", { recordId: made.entityId }, turn)).recordId).toBe(
      made.entityId,
    );
  },
);

test("update_file_records respects the agent owner's editor boundary", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const bob = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.bob,
    userId: "bob",
  });
  const root = await recordFixtures.file_folder(bob);
  await permissionRepository(bob).grant({
    entityId: root.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const create = (name: string) =>
    fixture.call(
      "create_folders",
      {
        requestId: crypto.randomUUID(),
        name,
        parentFolderId: root.entityId,
      },
      turn,
    );
  const source = (await create("Source")).records[0]!.recordId;
  const target = (await create("Target")).records[0]!.recordId;
  const moved = await fixture.call(
    "update_file_records",
    {
      requestId: crypto.randomUUID(),
      recordId: source,
      changes: { parentFolderId: target },
    },
    turn,
  );
  expect(moved.records[0]!.detail).toMatchObject({
    parentFolderId: target,
    accessEntityId: root.entityId,
    level: "edit",
  });
  expect(
    await rejection(
      fixture.call(
        "update_file_records",
        {
          requestId: crypto.randomUUID(),
          recordId: source,
          changes: { parentFolderId: null, confirmAccessChange: true },
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("approval rechecks a folder that acquired a child after the proposal", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const { entityId } = await recordFixtures.file_folder(ownerContext());
  const proposalId = await fixture.pending(
    "delete_records",
    { requestId: crypto.randomUUID(), recordType: "file_folder", recordIds: [entityId] },
    turn,
  );
  const child = await fixture.call(
    "create_folders",
    { requestId: crypto.randomUUID(), name: "Child", parentFolderId: entityId },
    turn,
  );
  const work = await ownerAgentWork(f.db, fixture.owner);
  expect((await work.approveProposal(proposalId)).result.outcome).toEqual({
    status: "failed",
    error: "Move or delete this folder's contents first.",
  });
  expect((await deletionState(entityId)).deletedAt).toBeNull();
  expect((await deletionState(child.records[0]!.recordId)).deletedAt).toBeNull();
});

test("a non-empty folder blocks deletion but guards deletion of its child", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const folder = await fixture.call(
    "create_folders",
    { requestId: crypto.randomUUID(), name: "Parent" },
    turn,
  );
  const child = await fixture.call(
    "create_folders",
    {
      requestId: crypto.randomUUID(),
      name: "Child",
      parentFolderId: folder.records[0]!.recordId,
    },
    turn,
  );
  expect(
    await rejection(
      fixture.pending(
        "delete_records",
        {
          requestId: crypto.randomUUID(),
          recordType: "file_folder",
          recordIds: [folder.records[0]!.recordId],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  const recordId = child.records[0]!.recordId;
  expect((await fixture.call("get_records", { recordId }, turn)).recordId).toBe(recordId);
  const parentId = folder.records[0]!.recordId;
  const before = await deletionState(parentId);
  const proposalId = await fixture.pending(
    "delete_records",
    { requestId: crypto.randomUUID(), recordType: "file_folder", recordIds: [recordId] },
    turn,
  );
  expect((await deletionState(parentId)).version - before.version).toBe(1);
  const work = await ownerAgentWork(f.db, fixture.owner);
  expect((await work.approveProposal(proposalId)).result.outcome.status).toBe("executed");
  expect((await deletionState(recordId)).deletedAt).not.toBeNull();
  expect(await deletionState(parentId)).toEqual({ version: before.version + 3, deletedAt: null });
});

for (const type of recordTypesWith("context", true)) {
  test(`get_records resolves ${type} and preserves its typed detail`, async () => {
    const fixture = await mcpFixture(f);
    const made = await recordFixtures[type](ownerContext());
    const read = await fixture.call(
      "get_records",
      { recordId: made.entityId },
      dmTurn(fixture.dm.id),
    );
    expect(read).toMatchObject({
      recordId: made.entityId,
      type,
      title: made.title,
      archived: false,
    });
    const [entity] = await f.db.select().from(entities).where(eq(entities.entityId, made.entityId));
    expect(read.createdAt).toBe(entity!.createdAt.toISOString());
    expect(read.createdByActorEntityId).toBe(entity!.createdByActorEntityId);
    expect(read.location).toBe(
      entity!.accessEntityId === made.entityId ? null : entity!.accessEntityId,
    );
    expect(read.responsibleActorEntityId).toBe(entity!.responsibleActorEntityId);
  });
}

test("generic reads and search respect disabled apps", async () => {
  const fixture = await mcpFixture(f);
  const made = await recordFixtures.project(ownerContext());
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  const turn = dmTurn(fixture.dm.id);
  expect(
    await rejection(fixture.call("get_records", { recordId: made.entityId }, turn)),
  ).toBeInstanceOf(AppDisabledError);
  for (const match of ["name", "content"] as const) {
    const result = await fixture.call(
      "search",
      { query: made.title, match, type: "project" },
      turn,
    );
    expect(result.items).toEqual([]);
  }
});

for (const type of recordTypesWith("search", true)) {
  test(`both search matches find ${type} through the shared search`, async () => {
    const fixture = await mcpFixture(f);
    const made = await recordFixtures[type](ownerContext());
    for (const match of ["name", "content"] as const) {
      const result = await fixture.call(
        "search",
        { query: made.title, match, type },
        dmTurn(fixture.dm.id),
      );
      expect(result.items).toContainEqual(
        expect.objectContaining({
          type,
          id: made.entityId,
          title: made.title,
        }),
      );
    }
  });
}

test("related links need edit on the anchor, view on the other end, and grant no access", async () => {
  const fixture = await mcpFixture(f);
  const own = f.forActor(f.alice);
  const foreign = f.forActor(f.bob);
  const left = await own.projects.create({ name: "Editable" });
  const right = await foreign.projects.create({ name: "View only" });
  const hidden = await foreign.projects.create({ name: "Hidden" });
  await foreign.permissions.grant({
    entityId: right.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const turn = dmTurn(fixture.dm.id);
  const pair = {
    updates: [
      {
        recordId: left.entityId,
        otherRecordId: right.entityId,
        linked: true,
      },
    ],
    requestId: crypto.randomUUID(),
  };
  const linked = await fixture.call("update_record_links", pair, turn);
  const replayed = await fixture.call("update_record_links", pair, turn);
  expect(linked).toEqual({
    records: pair.updates.map((item) => ({ ...item, relation: "related_to" })),
  });
  expect(replayed).toEqual(linked);
  const page = await fixture.call(
    "list_related",
    { recordId: left.entityId, group: "links" },
    turn,
  );
  expect(page.links?.items).toContainEqual(
    expect.objectContaining({
      entityId: right.entityId,
      relation: "related_to",
      direction: "none",
    }),
  );
  expect(
    await rejection(
      fixture.call(
        "update_record_links",
        {
          ...pair,
          requestId: crypto.randomUUID(),
          updates: [{ recordId: right.entityId, otherRecordId: left.entityId, linked: true }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      fixture.call(
        "update_record_links",
        {
          ...pair,
          requestId: crypto.randomUUID(),
          updates: [{ ...pair.updates[0], otherRecordId: hidden.entityId }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(fixture.call("get_records", { recordId: hidden.entityId }, turn)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await fixture.call(
      "update_record_links",
      {
        requestId: crypto.randomUUID(),
        updates: pair.updates.map((item) => ({ ...item, linked: false })),
      },
      turn,
    ),
  ).toEqual({ records: linked.records.map((item) => ({ ...item, linked: false })) });
  expect(
    (await fixture.call("list_related", { recordId: left.entityId, group: "links" }, turn)).links
      ?.items,
  ).toEqual([]);
});

test("generic verbs reject a record type they do not cover and name the types they do", async () => {
  const ctx = ownerContext();
  const tools = mcpRecordTools(ctx, { userId: "alice", organizationId: f.orgA });
  const contact = await recordFixtures.contact(ctx);
  const event = await recordFixtures.calendar_event(ctx);
  const requestId = crypto.randomUUID();
  const cases = [
    [
      () => tools.archive({ requestId, recordIds: [event.entityId], archived: true }),
      "archive_records does not work for a calendar_event. It works for task, project, contact, company, label, channel, table, interface.",
    ],
    [
      () => tools.delete({ requestId, recordType: "task", recordIds: [contact.entityId] }),
      "Every record ID must be a task.",
    ],
    [
      () => tools.share({ requestId, recordId: contact.entityId, actorId: f.bob, level: "view" }),
      "share_records does not work for a contact. It works for project, file, file_folder, table, interface.",
    ],
  ] as const;
  for (const [call, message] of cases) {
    const error = await rejection(call());
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toBe(message);
  }
  const [stored] = await f.db.select().from(entities).where(eq(entities.entityId, event.entityId));
  expect(stored!.archivedAt).toBeNull();
});

test("archive_records archives a task, and list_tasks leaves it out unless asked", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const task = await recordFixtures.task(ownerContext());
  const archive = (archived: boolean) =>
    fixture.call(
      "archive_records",
      { requestId: crypto.randomUUID(), recordIds: [task.entityId], archived },
      turn,
    );
  const listed = async (archived?: RecordArchiveState) =>
    (await fixture.call("list_tasks", archived ? { archived } : {}, turn)).items.map((item) => [
      item.id,
      item.archived,
    ]);
  expect(await archive(true)).toEqual({ recordIds: [task.entityId], archived: true });
  expect(await listed()).not.toContainEqual([task.entityId, true]);
  expect(await listed("archived")).toEqual([[task.entityId, true]]);
  expect(await listed("all")).toContainEqual([task.entityId, true]);
  expect((await fixture.call("get_records", { recordId: task.entityId }, turn)).archived).toBe(
    true,
  );
  expect(await archive(false)).toEqual({ recordIds: [task.entityId], archived: false });
  expect(await listed()).toContainEqual([task.entityId, false]);
});

test("label changes preserve unrelated labels across tasks and files and reject folders atomically", async () => {
  const { call } = await dmToolsFixture(f);
  const ctx = ownerContext();
  const task = await recordFixtures.task(ctx);
  const file = await recordFixtures.file(ctx);
  const folder = await recordFixtures.file_folder(ctx);
  const recordIds = [task.entityId, file.entityId];
  const { records } = await call("create_labels", {
    requestId: crypto.randomUUID(),
    records: [{ name: "Keep" }, { name: "Remove" }, { name: "Add" }],
  });
  const keep = records[0]!.recordId;
  const remove = records[1]!.recordId;
  const add = records[2]!.recordId;
  await call("update_record_labels", {
    requestId: crypto.randomUUID(),
    recordIds,
    changes: { add: [keep, remove] },
  });
  const input = {
    requestId: crypto.randomUUID(),
    recordIds,
    changes: { add: [add], remove: [remove] },
  };
  expect(await call("update_record_labels", input)).toEqual({ recordIds });
  expect(
    await rejection(
      call("update_record_labels", {
        requestId: crypto.randomUUID(),
        recordIds: [task.entityId, folder.entityId],
        changes: { remove: [keep] },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const read = async (recordId: string) => call("get_records", { recordId });
  expect(detail("task", await read(task.entityId)).labels.map(({ id }) => id)).toEqual([add, keep]);
  expect(detail("file", await read(file.entityId)).labels?.map(({ id }) => id)).toEqual([
    add,
    keep,
  ]);
  await call("update_record_labels", {
    requestId: crypto.randomUUID(),
    recordIds: [file.entityId],
    changes: { remove: [add] },
  });
  expect(await call("update_record_labels", input)).toEqual({ recordIds });
  expect(detail("file", await read(file.entityId)).labels?.map(({ id }) => id)).toEqual([keep]);
});

test("archive_records archives and restores mixed supported types and replays without new activity", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const ctx = ownerContext();
  const recordIds: string[] = [];
  for (const type of ["company", "contact", "task", "project", "channel", "label"] as const)
    recordIds.push((await recordFixtures[type](ctx)).entityId);
  for (const archived of [true, false]) {
    const input = { requestId: crypto.randomUUID(), recordIds, archived };
    expect(await fixture.call("archive_records", input, turn)).toEqual({ recordIds, archived });
    const activities = [];
    for (const recordId of recordIds) {
      expect((await fixture.call("get_records", { recordId }, turn)).archived).toBe(archived);
      activities.push(await fixture.call("list_activity", { recordId }, turn));
    }
    expect(await fixture.call("archive_records", input, turn)).toEqual({ recordIds, archived });
    for (const [index, recordId] of recordIds.entries())
      expect(await fixture.call("list_activity", { recordId }, turn)).toEqual(activities[index]!);
  }
});

test("archive_records rolls back earlier writes when a later type is unsupported", async () => {
  const ctx = ownerContext();
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const company = await recordFixtures.company(ctx);
  const event = await recordFixtures.calendar_event(ctx);
  const before = await fixture.call("list_activity", { recordId: company.entityId }, turn);
  expect(
    await rejection(
      mcpRecordTools(ctx, fixture.owner).archive({
        requestId: crypto.randomUUID(),
        recordIds: [company.entityId, event.entityId],
        archived: true,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await fixture.call("get_records", { recordId: company.entityId }, turn)).archived).toBe(
    false,
  );
  expect(await fixture.call("list_activity", { recordId: company.entityId }, turn)).toEqual(before);
});

test("archive_records needs owner access on every project and rolls back an earlier edit", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const company = await recordFixtures.company(ownerContext());
  const project = await recordFixtures.project(
    new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.bob,
      userId: "bob",
    }),
  );
  await f.forActor(f.bob).permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  expect(
    await rejection(
      fixture.call(
        "archive_records",
        {
          requestId: crypto.randomUUID(),
          recordIds: [company.entityId, project.entityId],
          archived: true,
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  for (const recordId of [company.entityId, project.entityId])
    expect((await fixture.call("get_records", { recordId }, turn)).archived).toBe(false);
});

test("archive_records replay checks access to every selected record", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const first = await recordFixtures.project(ownerContext());
  const second = await recordFixtures.project(ownerContext());
  const input = {
    requestId: crypto.randomUUID(),
    recordIds: [first.entityId, second.entityId],
    archived: true,
  };
  expect(await fixture.call("archive_records", input, turn)).toEqual({
    recordIds: input.recordIds,
    archived: true,
  });
  await f.db
    .delete(entityGrants)
    .where(
      and(eq(entityGrants.entityId, second.entityId), eq(entityGrants.actorEntityId, f.alice)),
    );
  expect(await rejection(fixture.call("archive_records", input, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await fixture.call("get_records", { recordId: first.entityId }, turn)).archived).toBe(
    true,
  );
});

test("blocks links two tasks only", async () => {
  const fixture = await mcpFixture(f);
  const ctx = ownerContext();
  const task = await recordFixtures.task(ctx);
  const project = await recordFixtures.project(ctx);
  const turn = dmTurn(fixture.dm.id);
  for (const [recordId, otherRecordId] of [
    [task.entityId, project.entityId],
    [project.entityId, task.entityId],
  ] as const)
    expect(
      await rejection(
        fixture.call(
          "update_record_links",
          {
            requestId: crypto.randomUUID(),
            updates: [{ recordId, otherRecordId, relation: "blocks", linked: true }],
          },
          turn,
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  const related = await fixture.call(
    "list_related",
    { recordId: task.entityId, group: "links" },
    turn,
  );
  expect(related.links?.items).toEqual([]);
});

test("related cursors name their group and generic activity returns record changes", async () => {
  const fixture = await mcpFixture(f);
  const made = await recordFixtures.contact(ownerContext());
  const turn = dmTurn(fixture.dm.id);
  expect(
    await rejection(fixture.call("list_related", { recordId: made.entityId, cursor: "bad" }, turn)),
  ).toBeInstanceOf(ValidationError);
  const activity = await fixture.call("list_activity", { recordId: made.entityId }, turn);
  expect(activity.items).toContainEqual(
    expect.objectContaining({ entityId: made.entityId, action: "created" }),
  );
});

test("list_related exposes field labels and notes without merging two references", async () => {
  const fixture = await mcpFixture(f);
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true })
    .onConflictDoNothing();
  const ctx = ownerContext();
  const target = await recordFixtures.project(ctx);
  const columns = ["Customer", "Supplier"].map((name) => ({
    id: crypto.randomUUID(),
    name,
    type: "record",
    types: ["project"],
    multiple: true,
    inverseName: `${name} orders`,
  }));
  const repo = tablesRepository(ctx);
  const table = await repo.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Orders", columns }),
  );
  const row = (
    await repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: [
          {
            action: "create",
            values: Object.fromEntries(columns.map((column) => [column.id, [target.entityId]])),
          },
        ],
      }),
    )
  ).rows[0]!;
  await f.db
    .update(tableRowReferences)
    .set({ note: "Priority customer" })
    .where(
      and(
        eq(tableRowReferences.organizationId, f.orgA),
        eq(tableRowReferences.rowEntityId, row.entityId),
        eq(tableRowReferences.columnId, columns[0]!.id),
      ),
    );
  const turn = dmTurn(fixture.dm.id);
  const page = (
    await fixture.call(
      "list_related",
      { recordId: target.entityId, group: "structure", limit: 1 },
      turn,
    )
  ).structure!;
  const next = (
    await fixture.call(
      "list_related",
      {
        recordId: target.entityId,
        group: "structure",
        limit: 1,
        cursor: page.nextCursor!,
      },
      turn,
    )
  ).structure!;
  expect(
    [...page.items, ...next.items]
      .map((item) => item.fieldId)
      .toSorted((a, b) => (a ?? "").localeCompare(b ?? "")),
  ).toEqual(columns.map((column) => column.id).toSorted((a, b) => a.localeCompare(b)));
  expect(next.nextCursor).toBeNull();
  const filtered = await fixture.call(
    "list_related",
    { recordId: target.entityId, fieldId: columns[0]!.id },
    turn,
  );
  expect(filtered.structure?.items).toMatchObject([
    {
      entityId: row.entityId,
      fieldId: columns[0]!.id,
      label: "Customer orders",
      note: "Priority customer",
      direction: "incoming",
    },
  ]);
  expect(filtered.links).toBeUndefined();
});
