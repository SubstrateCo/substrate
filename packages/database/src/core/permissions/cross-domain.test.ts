import { recordCapabilities } from "@substrate/contracts/access/capabilities";

import { AccessDeniedError, ValidationError } from "../../errors";
import { recordLabels } from "../../features/context/records/labels";
import { related } from "../../features/context/records/related";
import { searchableTypes, searchRecords } from "../../features/context/records/search";
import { contextSearch } from "../../features/context/search";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { connectOrganizations } from "../../testing/messaging";
import { recordFixtures, type CreatedType, type MadeRecord } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { createActor } from "../actors/provisioning/provisioning";
import { linkRepository } from "../links/repository";
import { member } from "../organizations/schema";
import { RepositoryContext, type PermissionLevel } from "../repository-context";
import { wordPrefixQuery } from "../search/matching";
import { readableCondition, readableSearchEntity } from "./visibility";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

// Keep the expected access independent of the record registry and its parent traversal.
const policies: Record<CreatedType, { root: CreatedType; member: "edit" | null }> = {
  project: { root: "project", member: null },
  task: { root: "project", member: null },
  table: { root: "table", member: null },
  table_row: { root: "table", member: null },
  interface: { root: "interface", member: null },
  file_folder: { root: "file_folder", member: null },
  file: { root: "file", member: null },
  channel: { root: "channel", member: null },
  calendar: { root: "calendar", member: null },
  calendar_event: { root: "calendar", member: null },
  contact: { root: "contact", member: "edit" },
  company: { root: "company", member: "edit" },
  label: { root: "label", member: "edit" },
};

const levels = ["view", "comment", "edit", "owner"] as const;

async function checkAccess(
  actorEntityId: string,
  type: CreatedType,
  entityId: string,
  expected: PermissionLevel | null,
) {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
  if (type !== "channel" && type !== "calendar" && type !== "label") {
    const actions = recordCapabilities(type, { level: expected, archived: false });
    expect(actions.canView).toBe(expected !== null);
    expect(actions.canEdit).toBe(expected === "edit" || expected === "owner");
    for (const [action, allowed] of [
      ["view", actions.canView],
      ["comment", actions.canComment],
      ["edit", actions.canEdit],
      ["manage", actions.canManageAccess],
    ] as const) {
      const authorized = ctx.authorize(entityId, action, { type });
      if (allowed && expected) expect((await authorized).level).toBe(expected);
      else expect(await rejection(authorized)).toBeInstanceOf(AccessDeniedError);
    }
    expect(actions.canComment).toBe(
      type !== "file" &&
        type !== "file_folder" &&
        type !== "table" &&
        type !== "interface" &&
        expected !== null &&
        expected !== "view",
    );
  }
  for (const minimum of levels) {
    const allowed = expected !== null && levels.indexOf(minimum) <= levels.indexOf(expected);
    const point = ctx.requireAccess(entityId, minimum, { type });
    if (allowed) expect((await point).level).toBe(expected);
    else expect(await rejection(point)).toBeInstanceOf(AccessDeniedError);

    const [reads] = await f.db.execute(sql`
      SELECT ${ctx.accessLevel(sql`rec.entity_id`)} AS level,
        ${readableCondition(ctx.scope, sql`rec.entity_id`, minimum)} AS untyped,
        ${readableCondition(ctx.scope, sql`rec.entity_id`, minimum, type)} AS typed,
        ${readableSearchEntity(ctx.scope, [type], minimum)} AS joined
      FROM entities rec
      JOIN entities loc ON loc.organization_id = rec.organization_id
        AND loc.entity_id = rec.access_entity_id
      WHERE rec.organization_id = ${f.orgA} AND rec.entity_id = ${entityId}`);
    expect(reads, `${type}: ${expected} at ${minimum}`).toEqual({
      level: expected,
      untyped: allowed,
      typed: allowed,
      joined: allowed,
    });
  }
}

async function checkDiscovery(
  actorEntityId: string,
  type: CreatedType,
  record: MadeRecord,
  level: PermissionLevel | null,
) {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
  const searchable = searchableTypes.find((candidate) => candidate === type);
  if (!searchable) return;
  for (const minimum of ["view", "edit"] as const) {
    const visible = level !== null && levels.indexOf(level) >= levels.indexOf(minimum);
    for (const query of ["", record.title, ...(record.contentQuery ? [record.contentQuery] : [])]) {
      const rows = await searchRecords(ctx, {
        types: [searchable],
        query,
        words: wordPrefixQuery(query),
        match: "either",
        minimum,
        order: { by: "id" },
        limit: 30,
      });
      expect(
        rows.some((row) => row.id === record.entityId),
        `${type}: ${minimum} query ${query}`,
      ).toBe(visible);
    }
  }
}

const owner = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice, userId: "alice" });

test("denied actions leave the project version available for a subsequent owner claim", async () => {
  const ctx = owner();
  const { entityId } = await recordFixtures.project(ctx);
  const version = async () => (await ctx.requireAccess(entityId, "view")).entity.accessVersion;
  const before = await version();
  await ctx.transaction(async (tx) => {
    expect(await rejection(tx.authorize(entityId, "delete"))).toBeInstanceOf(ValidationError);
    expect(await rejection(tx.authorize(entityId, "share", { type: "file" }))).toBeInstanceOf(
      AccessDeniedError,
    );
  });
  expect(await version()).toBe(before);
  await ctx.transaction((tx) => tx.authorize(entityId, "archive"));
  expect(await version()).toBe(before + 1);
});

// SAFETY: policies is keyed by every created record type.
for (const type of Object.keys(policies) as CreatedType[]) {
  test(`${type}: point, list and search access follow the expected container`, async () => {
    const ctx = owner();
    const record = await recordFixtures[type](ctx);
    const { entityId } = record;
    const { root, member: memberLevel } = policies[type];
    const { container } = await ctx.requireAccess(entityId, "owner");
    expect(container.entityType).toBe(root);
    expect(container.entityId === entityId).toBe(root === type);
    await checkAccess(f.outsider, type, entityId, null);
    await checkDiscovery(f.outsider, type, record, null);
    const agent = await ownedAgent(f, "bob");
    const checkReaders = async (level: PermissionLevel | null) => {
      for (const actorEntityId of [f.bob, agent.actorId]) {
        await checkAccess(actorEntityId, type, entityId, level);
        await checkDiscovery(actorEntityId, type, record, level);
      }
    };
    await checkReaders(memberLevel);
    const grant = { entityId: container.entityId, actorEntityId: f.bob };
    const permissions = f.forActor(f.alice).permissions;
    if (memberLevel) {
      expect(await rejection(permissions.grant({ ...grant, level: "owner" }))).toBeInstanceOf(
        ValidationError,
      );
      expect(await rejection(permissions.revoke(grant))).toBeInstanceOf(ValidationError);
      await checkReaders(memberLevel);
      return;
    }
    expect(
      await rejection(
        permissions.grant({
          entityId: container.entityId,
          actorEntityId: agent.actorId,
          level: "owner",
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    const agentPermissions = f.forActor(agent.actorId).permissions;
    for (const level of ["view", "edit", "owner", "comment"] as const) {
      if (
        level === "comment" &&
        (root === "file" || root === "file_folder" || root === "interface")
      ) {
        expect(await rejection(permissions.grant({ ...grant, level }))).toBeInstanceOf(
          ValidationError,
        );
        await checkReaders("owner");
        continue;
      }
      await permissions.grant({ ...grant, level });
      if (level === "owner") {
        await agentPermissions.revoke(grant);
        await checkReaders(null);
        await permissions.grant({ ...grant, level });
      } else {
        expect(
          await rejection(agentPermissions.grant({ ...grant, level: "owner" })),
        ).toBeInstanceOf(AccessDeniedError);
        expect(
          await rejection(
            agentPermissions.revoke({ entityId: container.entityId, actorEntityId: f.alice }),
          ),
        ).toBeInstanceOf(AccessDeniedError);
      }
      await checkReaders(level);
    }
    await permissions.revoke(grant);
    await checkReaders(null);
  });
}

for (const [audience, level] of [
  ["workspace_view", "view"],
  ["workspace_edit", "edit"],
] as const) {
  test(`${audience}: a later member and their agent inherit nested tasks only in the joined workspace`, async () => {
    await connectOrganizations(f.db, f.orgA, f.orgB);
    const alice = f.forActor(f.alice);
    const project = await alice.projects.create({ name: "Team", audience });
    const projectEntityId = project.entityId;
    const parent = await alice.tasks.create({ projectEntityId, title: "Parent" });
    const child = await alice.tasks.create({
      projectEntityId,
      parentTaskEntityId: parent.entityId,
      title: "Milestone",
    });
    const discussion = await alice.tasks.ensureDiscussion(child.entityId);
    const note = await f.messaging("alice").sendMessage(discussion, "Team note");
    const search = async (organizationId: string, actorEntityId: string) => {
      const identity = { organizationId, userId: "outsider" };
      const ctx = new RepositoryContext(f.db, { ...identity, actorEntityId });
      const hits = await contextSearch(ctx, identity, { kind: "task", query: child.title });
      return hits.map((hit) => hit.id);
    };
    // The partner's account joins after creation. Its two actors have distinct scopes.
    const identity = { organizationId: f.orgA, userId: "outsider" };
    const id = crypto.randomUUID();
    await f.db.insert(member).values({ ...identity, id, role: "member" });
    const local = await createActor(f.db, { ...identity, type: "human" });
    const agent = await ownedAgent(f, identity.userId);
    await checkAccess(local.entityId, "project", projectEntityId, level);
    await checkAccess(agent.actorId, "task", child.entityId, level);
    expect(await search(f.orgA, agent.actorId)).toEqual([child.entityId]);
    expect(await search(f.orgB, f.outsider)).toEqual([]);
    await checkAccess(f.outsider, "task", child.entityId, null);
    const chat = f.messaging(identity.userId, f.orgA);
    expect((await chat.listMessages(discussion)).map((row) => row.id)).toEqual([note.id]);
    if (level === "edit") {
      const reply = await chat.sendMessage(discussion, "Reviewed");
      expect((await chat.listMessages(discussion)).map((row) => row.id)).toContain(reply.id);
    } else {
      expect(await rejection(chat.sendMessage(discussion, "Denied"))).toBeInstanceOf(
        AccessDeniedError,
      );
    }

    await f.db.update(member).set({ role: "admin" }).where(eq(member.id, id));
    await checkAccess(local.entityId, "task", child.entityId, level);
    await alice.projects.share(projectEntityId, local.entityId, "owner");
    await checkAccess(agent.actorId, "task", child.entityId, "owner");
    await f.db.delete(member).where(eq(member.id, id));
    await checkAccess(local.entityId, "project", projectEntityId, null);
    await checkAccess(agent.actorId, "task", child.entityId, null);
    expect(await search(f.orgA, agent.actorId)).toEqual([]);
    expect(await rejection(chat.listMessages(discussion))).toBeInstanceOf(AccessDeniedError);
  });
}

test("a shared contact reveals a linked task only while its project is shared", async () => {
  const ctx = owner();
  const task = await recordFixtures.task(ctx);
  const anchor = await recordFixtures.contact(ctx);
  await linkRepository(ctx).create({ entityId: anchor.entityId, otherEntityId: task.entityId });
  const identity = { organizationId: f.orgA, userId: "bob" };
  const reader = new RepositoryContext(f.db, { ...identity, actorEntityId: f.bob });
  const visible = async (expected: string[]) => {
    const hits = await contextSearch(reader, identity, { kind: "task", query: task.title });
    const labels = await recordLabels(reader, identity, [anchor.entityId, task.entityId]);
    const { links } = await related(reader, identity, anchor.entityId, { group: "links" });
    expect(hits.map((hit) => hit.id)).toEqual(expected);
    expect(labels.map((label) => label.id).sort()).toEqual([anchor.entityId, ...expected].sort());
    expect(links?.items.map((link) => link.entityId)).toEqual(expected);
  };
  await visible([]);
  const { container } = await ctx.requireAccess(task.entityId, "owner");
  const projects = f.forActor(f.alice).projects;
  await projects.share(container.entityId, f.bob, "view");
  await visible([task.entityId]);
  await projects.revoke(container.entityId, f.bob);
  await visible([]);
});

test("directory search and labels stay local when both workspaces have the same name match", async () => {
  const identity = { organizationId: f.orgB, userId: "outsider" };
  const reader = new RepositoryContext(f.db, { ...identity, actorEntityId: f.outsider });
  const foreign = await recordFixtures.contact(owner());
  const local = await recordFixtures.contact(reader);
  const hits = await contextSearch(reader, identity, { kind: "contact", query: foreign.title });
  const labels = await recordLabels(reader, identity, [foreign.entityId, local.entityId]);
  expect(hits.map((hit) => hit.id)).toEqual([local.entityId]);
  expect(labels.map((label) => label.id)).toEqual([local.entityId]);
});
