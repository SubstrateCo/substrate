import { AccessDeniedError } from "../../errors";
import { recordLabels } from "../../features/context/records/labels";
import { related } from "../../features/context/records/related";
import { contextSearch } from "../../features/context/search";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures, type CreatedType } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { linkRepository } from "../links/repository";
import { RepositoryContext, type PermissionLevel } from "../repository-context";
import { readableCondition, readableSearchEntity } from "./visibility";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

// Keep the expected access independent of the record registry and its parent traversal.
const policies: Record<CreatedType, { root: CreatedType; member: "edit" | null }> = {
  project: { root: "project", member: null },
  task: { root: "project", member: null },
  file_folder: { root: "file_folder", member: null },
  file: { root: "file", member: null },
  channel: { root: "channel", member: null },
  calendar: { root: "calendar", member: null },
  calendar_event: { root: "calendar", member: null },
  contact: { root: "contact", member: "edit" },
  contact_interaction: { root: "contact_interaction", member: "edit" },
  company: { root: "company", member: "edit" },
};

const levels = ["view", "comment", "edit", "owner"] as const;

async function checkAccess(
  actorEntityId: string,
  type: CreatedType,
  entityId: string,
  expected: PermissionLevel | null,
) {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
  for (const minimum of levels) {
    const allowed = expected !== null && levels.indexOf(minimum) <= levels.indexOf(expected);
    const point = ctx.requireAccess(entityId, minimum, { type });
    if (allowed) expect((await point).level).toBe(expected);
    else expect(await rejection(point)).toBeInstanceOf(AccessDeniedError);

    const [reads] = await f.db.execute(sql`
      SELECT ${readableCondition(ctx.scope, sql`rec.entity_id`, minimum)} AS untyped,
        ${readableCondition(ctx.scope, sql`rec.entity_id`, minimum, type)} AS typed,
        ${readableSearchEntity(ctx.scope, [type], minimum)} AS joined
      FROM entities rec
      JOIN entities loc ON loc.organization_id = rec.organization_id
        AND loc.entity_id = rec.access_entity_id
      WHERE rec.organization_id = ${f.orgA} AND rec.entity_id = ${entityId}`);
    expect(reads, `${type}: ${expected} at ${minimum}`).toEqual({
      untyped: allowed,
      typed: allowed,
      joined: allowed,
    });
  }
}

const owner = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice, userId: "alice" });

// SAFETY: policies is keyed by every created record type.
for (const type of Object.keys(policies) as CreatedType[]) {
  test(`${type}: point, list and search access follow the expected container`, async () => {
    const ctx = owner();
    const { entityId } = await recordFixtures[type](ctx);
    const { root, member } = policies[type];
    const { container } = await ctx.requireAccess(entityId, "owner");
    expect(container.entityType).toBe(root);
    expect(container.entityId === entityId).toBe(root === type);
    await checkAccess(f.bob, type, entityId, member);
    await checkAccess(f.outsider, type, entityId, null);
    const agent = await ownedAgent(f, "bob");
    if (member) {
      await checkAccess(agent.actorId, type, entityId, member);
      return;
    }
    const grant = { entityId: container.entityId, actorEntityId: f.bob };
    const permissions = f.forActor(f.alice).permissions;
    await permissions.grant({ ...grant, level: "view" });
    await checkAccess(agent.actorId, type, entityId, "view");
    await permissions.revoke(grant);
    await checkAccess(agent.actorId, type, entityId, null);
  });
}

test("a shared contact reveals a linked task only while its project is shared", async () => {
  await f.verifyEmails();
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
