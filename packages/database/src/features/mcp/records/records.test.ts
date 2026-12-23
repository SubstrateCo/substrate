import {
  archivableTypes,
  deletableTypes,
  entityTypes,
  recordTypesWith,
  shareableTypes,
} from "@substrate/contracts/records";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../errors";
import { entityGrants } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { entityActivity } from "../../activity/schema";
import { notifications } from "../../notifications/schema";
import { mcpRecordTools } from "./records";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const ownerContext = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

test.each(["file", "file_folder"] as const)(
  "approved MCP %s shares and direct revocation notify once per access change",
  async (recordType) => {
    const fixture = await mcpFixture(f);
    const turn = dmTurn(fixture.dm.id);
    const made = await recordFixtures[recordType](ownerContext());
    const work = await ownerAgentWork(f.db, fixture.owner);
    const grants = () =>
      f.db
        .select({ level: entityGrants.level })
        .from(entityGrants)
        .where(
          and(eq(entityGrants.entityId, made.entityId), eq(entityGrants.actorEntityId, f.bob)),
        );
    const alerts = () =>
      f.db
        .select({
          kind: notifications.kind,
          action: entityActivity.action,
          changes: entityActivity.changes,
        })
        .from(notifications)
        .innerJoin(entityActivity, sql`${entityActivity.id}::text = ${notifications.eventKey}`)
        .where(
          and(
            eq(notifications.organizationId, f.orgA),
            eq(notifications.entityId, made.entityId),
            eq(notifications.recipientActorEntityId, f.bob),
          ),
        );
    for (const [level, before, kind] of [
      ["view", null, "access_granted"],
      ["edit", "view", "access_changed"],
      [null, "edit", "access_removed"],
    ] as const) {
      const input = {
        requestId: crypto.randomUUID(),
        recordId: made.entityId,
        actorId: f.bob,
        level,
      };
      expect(await grants()).toEqual(before ? [{ level: before }] : []);
      const previousAlerts = await alerts();
      if (level) {
        const proposalId = await fixture.propose("share_record", input, turn);
        expect(await grants()).toEqual(before ? [{ level: before }] : []);
        expect((await work.approveProposal(proposalId)).result.outcome).toMatchObject({
          status: "executed",
          result: { recordId: made.entityId, actorId: f.bob, level },
        });
      } else {
        expect(await fixture.call("share_record", input, turn)).toEqual({
          recordId: made.entityId,
          actorId: f.bob,
          level,
        });
      }
      expect(await grants()).toEqual(level ? [{ level }] : []);
      const changedAlerts = await alerts();
      expect(changedAlerts).toHaveLength(previousAlerts.length + 1);
      expect(changedAlerts).toContainEqual({
        kind,
        action: level ? "shared" : "unshared",
        changes: { before: { level: before }, after: { level } },
      });
      expect(await fixture.call("share_record", input, turn)).toEqual({
        recordId: made.entityId,
        actorId: f.bob,
        level,
      });
      expect(await alerts()).toEqual(changedAlerts);
    }
  },
);

test.each(shareableTypes)(
  "generic %s sharing changes and removes the recipient's access",
  async (recordType) => {
    const ctx = ownerContext();
    const made = await recordFixtures[recordType](ctx);
    const tools = mcpRecordTools(ctx, { userId: "alice", organizationId: f.orgA });
    const bob = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.bob,
      userId: "bob",
    });
    expect(await rejection(bob.requireAccess(made.entityId, "view"))).toBeInstanceOf(
      AccessDeniedError,
    );
    for (const level of ["view", "edit", null] as const) {
      await tools.share({
        requestId: crypto.randomUUID(),
        recordId: made.entityId,
        actorId: f.bob,
        level,
      });
      if (level) expect((await bob.requireAccess(made.entityId, level)).level).toBe(level);
      else
        expect(await rejection(bob.requireAccess(made.entityId, "view"))).toBeInstanceOf(
          AccessDeniedError,
        );
    }
  },
);

test("generic record reads and archive actions use a channel's shared identity", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const channel = await fixture.alice.createConversation({ kind: "channel", name: "Launch" });
  expect(await fixture.call("get_record", { recordId: channel.id }, turn)).toMatchObject({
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

test.each(["table"] as const)(
  "get_record of a %s checks its access once in get_record and once in the domain read",
  async (recordType) => {
    await f.verifyEmails();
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

test("get_record reuses authorized container archive state without extra archive queries", async () => {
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

test("a table deletion proposal checks each target without repeating its type lookup", async () => {
  const tracked = recordQueries();
  const fixture = await mcpFixture({ ...f, db: tracked.db });
  const { entityId } = await recordFixtures.table(ownerContext());
  const proposalId = await fixture.pending(
    "delete_records",
    { requestId: crypto.randomUUID(), recordType: "table", recordIds: [entityId] },
    dmTurn(fixture.dm.id),
  );
  expect(proposalId).toBeTruthy();
  expect((await f.forActor(f.alice).tables.get(entityId)).name).toBe("Tracker");
  const probes = tracked.queries.filter(
    (query, i) => tracked.parameters[i]!.includes(entityId) && selectsFrom(query, "entities"),
  );
  expect(probes.length).toBeLessThanOrEqual(5);
});

test.each(deletableTypes)(
  "a %s batch waits for approval and deletes every selected record",
  async (recordType) => {
    const fixture = await mcpFixture(f);
    const turn = dmTurn(fixture.dm.id);
    const first = await recordFixtures[recordType](ownerContext());
    const second = await recordFixtures[recordType](ownerContext());
    const recordIds = [first.entityId, second.entityId];
    if (recordType === "project")
      await fixture.call(
        "archive_records",
        { requestId: crypto.randomUUID(), recordIds, archived: true },
        turn,
      );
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
      expect((await fixture.call("get_record", { recordId }, turn)).recordId).toBe(recordId);
    const work = await ownerAgentWork(f.db, fixture.owner);
    expect((await work.approveProposal(proposalId)).result.outcome).toMatchObject({
      status: "executed",
      result: { deleted: true, recordType, recordIds },
    });
    for (const recordId of recordIds)
      expect(await rejection(fixture.call("get_record", { recordId }, turn))).toBeInstanceOf(
        AccessDeniedError,
      );
  },
);

test.each(["table", "interface"] as const)(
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
    expect((await fixture.call("get_record", { recordId: made.entityId }, turn)).recordId).toBe(
      made.entityId,
    );
  },
);

test("generic deletion rolls back earlier deletes when a later record needs owner access", async () => {
  const ctx = ownerContext();
  const first = await recordFixtures.table(ctx);
  const bob = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.bob,
    userId: "bob",
  });
  const second = await recordFixtures.table(bob);
  await f.forActor(f.bob).permissions.grant({
    entityId: second.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const tools = mcpRecordTools(ctx, { userId: "alice", organizationId: f.orgA });
  expect(
    await rejection(
      tools.delete({
        requestId: crypto.randomUUID(),
        recordType: "table",
        recordIds: [first.entityId, second.entityId],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  for (const recordId of [first.entityId, second.entityId])
    expect((await tools.get({ recordId })).recordId).toBe(recordId);
});

test("generic task deletion prunes a selected descendant through an unselected parent", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Nested" });
  const root = await repos.tasks.create({ projectEntityId: project.entityId, title: "Root" });
  const parent = await repos.tasks.create({
    projectEntityId: project.entityId,
    parentTaskEntityId: root.entityId,
    title: "Parent",
  });
  const leaf = await repos.tasks.create({
    projectEntityId: project.entityId,
    parentTaskEntityId: parent.entityId,
    title: "Leaf",
  });
  const kept = await repos.tasks.create({ projectEntityId: project.entityId, title: "Keep" });
  const tools = mcpRecordTools(ownerContext(), { userId: "alice", organizationId: f.orgA });
  await tools.delete({
    requestId: crypto.randomUUID(),
    recordType: "task",
    recordIds: [leaf.entityId, root.entityId],
  });
  for (const recordId of [root.entityId, parent.entityId, leaf.entityId])
    expect(await rejection(tools.get({ recordId }))).toBeInstanceOf(AccessDeniedError);
  expect((await tools.get({ recordId: kept.entityId })).recordId).toBe(kept.entityId);
});

test("a folder deletion refuses non-empty folders before proposing", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const folder = await fixture.call(
    "create_folder",
    { requestId: crypto.randomUUID(), name: "Parent" },
    turn,
  );
  const child = await fixture.call(
    "create_folder",
    {
      requestId: crypto.randomUUID(),
      name: "Child",
      parentFolderId: folder.entityId,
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
          recordIds: [folder.entityId],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await fixture.call("get_record", { recordId: child.entityId }, turn)).recordId).toBe(
    child.entityId,
  );
});

for (const type of entityTypes.filter((type) => type !== "actor")) {
  test(`get_record resolves ${type} and preserves its typed detail`, async () => {
    const fixture = await mcpFixture(f);
    const made = await recordFixtures[type](ownerContext());
    const read = await fixture.call(
      "get_record",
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
  const made = await recordFixtures.table(ownerContext());
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  const turn = dmTurn(fixture.dm.id);
  expect(
    await rejection(fixture.call("get_record", { recordId: made.entityId }, turn)),
  ).toBeInstanceOf(AppDisabledError);
  for (const match of ["name", "content"] as const) {
    const result = await fixture.call("search", { query: made.title, match, type: "table" }, turn);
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
    recordId: left.entityId,
    otherRecordId: right.entityId,
    requestId: crypto.randomUUID(),
  };
  const linked = await fixture.call("link_records", pair, turn);
  const replayed = await fixture.call("link_records", pair, turn);
  expect(linked).toEqual({ linked: true });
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
        "link_records",
        {
          ...pair,
          requestId: crypto.randomUUID(),
          recordId: right.entityId,
          otherRecordId: left.entityId,
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      fixture.call(
        "link_records",
        {
          ...pair,
          requestId: crypto.randomUUID(),
          otherRecordId: hidden.entityId,
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(fixture.call("get_record", { recordId: hidden.entityId }, turn)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await fixture.call("unlink_records", { ...pair, requestId: crypto.randomUUID() }, turn),
  ).toEqual({ linked: false });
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
      "archive_records does not work for a calendar_event. It works for task, project, contact, company, channel.",
    ],
    [
      () => tools.delete({ requestId, recordType: "task", recordIds: [contact.entityId] }),
      "Every record ID must be a task.",
    ],
    [
      () => tools.share({ requestId, recordId: contact.entityId, actorId: f.bob, level: "view" }),
      "share_record does not work for a contact. It works for project, table, interface, file, file_folder.",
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
  expect((await fixture.call("get_record", { recordId: task.entityId }, turn)).archived).toBe(true);
  expect(await archive(false)).toEqual({ recordIds: [task.entityId], archived: false });
  expect(await listed()).toContainEqual([task.entityId, false]);
});

test("archive_records archives and restores mixed supported types and replays without new activity", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const ctx = ownerContext();
  const recordIds: string[] = [];
  for (const type of archivableTypes) recordIds.push((await recordFixtures[type](ctx)).entityId);
  for (const archived of [true, false]) {
    const input = { requestId: crypto.randomUUID(), recordIds, archived };
    expect(await fixture.call("archive_records", input, turn)).toEqual({ recordIds, archived });
    const activities = [];
    for (const recordId of recordIds) {
      expect((await fixture.call("get_record", { recordId }, turn)).archived).toBe(archived);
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
  expect((await fixture.call("get_record", { recordId: company.entityId }, turn)).archived).toBe(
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
    expect((await fixture.call("get_record", { recordId }, turn)).archived).toBe(false);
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
  expect((await fixture.call("get_record", { recordId: first.entityId }, turn)).archived).toBe(
    true,
  );
});

test("generic channel archive requires its creator even with a structural owner grant", async () => {
  await f.verifyEmails();
  const ctx = ownerContext();
  const channel = await recordFixtures.channel(ctx);
  await f.messaging("bob").joinConversation(channel.entityId);
  await f.db
    .insert(entityGrants)
    .values({
      organizationId: f.orgA,
      entityId: channel.entityId,
      actorEntityId: f.bob,
      level: "owner",
    })
    .onConflictDoUpdate({
      target: [entityGrants.organizationId, entityGrants.entityId, entityGrants.actorEntityId],
      set: { level: "owner" },
    });
  const bob = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.bob,
    userId: "bob",
  });
  expect((await bob.requireAccess(channel.entityId, "owner")).level).toBe("owner");
  expect(
    await rejection(
      mcpRecordTools(bob, { userId: "bob", organizationId: f.orgA }).archive({
        requestId: crypto.randomUUID(),
        recordIds: [channel.entityId],
        archived: true,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    (
      await mcpRecordTools(ctx, { userId: "alice", organizationId: f.orgA }).get({
        recordId: channel.entityId,
      })
    ).archived,
  ).toBe(false);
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
          "link_records",
          { requestId: crypto.randomUUID(), recordId, otherRecordId, relation: "blocks" },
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
