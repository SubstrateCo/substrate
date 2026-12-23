import type { OptionalAppId } from "@substrate/contracts/apps";
import type { EntityType } from "@substrate/contracts/records";

import { AccessDeniedError, AppDisabledError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures, type CreatedType } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { createActor } from "../actors/provisioning/provisioning";
import { organizationApps } from "../apps/schema";
import { member } from "../organizations/schema";
import { RepositoryContext, type PermissionLevel } from "../repository-context";
import { readableCondition, readableJoinedEntity } from "./visibility";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

// These are policy expectations, not values derived from the permission registry under test.
const policies: Record<
  CreatedType,
  { container: EntityType; members: boolean; app: OptionalAppId | null }
> = {
  channel: { container: "channel", members: false, app: null },
  file_folder: { container: "file_folder", members: false, app: null },
  file: { container: "file", members: false, app: null },
  project: { container: "project", members: false, app: "tasks" },
  task: { container: "project", members: false, app: "tasks" },
  contact: { container: "contact", members: true, app: null },
  contact_interaction: { container: "contact_interaction", members: true, app: null },
  company: { container: "company", members: true, app: null },
  table: { container: "table", members: false, app: "tables" },
  table_row: { container: "table", members: false, app: "tables" },
  calendar: { container: "calendar", members: false, app: "calendar" },
  calendar_event: { container: "calendar", members: false, app: "calendar" },
  interface: { container: "interface", members: false, app: "interfaces" },
};

const levels = ["view", "comment", "edit", "owner"] as const;
const allowed: Record<PermissionLevel, readonly PermissionLevel[]> = {
  view: ["view"],
  comment: ["view", "comment"],
  edit: ["view", "comment", "edit"],
  owner: levels,
};

const entityColumns = {
  organizationId: sql`e.organization_id`,
  entityId: sql`e.entity_id`,
  entityType: sql`e.entity_type`,
  deletedAt: sql`e.deleted_at`,
};
const containerColumns = {
  organizationId: sql`c.organization_id`,
  entityId: sql`c.entity_id`,
  entityType: sql`c.entity_type`,
  deletedAt: sql`c.deleted_at`,
};

async function checkReads(
  type: CreatedType,
  entityId: string,
  actorEntityId: string,
  organizationId: string,
  level: PermissionLevel | null,
  label: string,
  enabled: boolean,
) {
  const ctx = new RepositoryContext(f.db, { organizationId, actorEntityId });
  const expected: string[] = [];
  const queries = levels.flatMap((minimum) => {
    const canRead = enabled && level !== null && allowed[level].includes(minimum);
    return (
      [
        ["untyped", readableCondition(ctx.scope, sql`e.entity_id`, minimum)],
        ["typed", readableCondition(ctx.scope, sql`e.entity_id`, minimum, type)],
        [
          "joined",
          readableJoinedEntity(ctx.scope, entityColumns, containerColumns, minimum, [type]),
        ],
      ] as const
    ).map(([path, condition]) => {
      if (canRead) expected.push(`${path}:${minimum}`);
      return sql`SELECT ${`${path}:${minimum}`} AS path
        FROM entities e
        JOIN entities c ON c.organization_id = e.organization_id
          AND c.entity_id = e.access_entity_id
        WHERE e.organization_id = ${organizationId} AND e.entity_id = ${entityId}::uuid
          AND ${condition}`;
    });
  });
  const rows = await f.db.execute<{ path: string }>(sql.join(queries, sql` UNION ALL `));
  expect(rows.map((row) => row.path).sort(), label).toEqual(expected.sort());
  for (const minimum of levels) {
    const result = ctx.requireAccess(entityId, minimum, { type });
    const hasPermission = level !== null && allowed[level].includes(minimum);
    if (enabled && hasPermission) expect((await result).level, `${label}:${minimum}`).toBe(level);
    else
      expect(await rejection(result), `${label}:${minimum}`).toBeInstanceOf(
        hasPermission && !enabled ? AppDisabledError : AccessDeniedError,
      );
  }
}

// SAFETY: recordFixtures has exactly one key for every CreatedType.
for (const type of Object.keys(recordFixtures) as CreatedType[]) {
  test(`${type}: independent role/grant matrix agrees for point and set reads`, async () => {
    const policy = policies[type];
    // One user has an admin actor here and an owner actor in another workspace. The foreign
    // actor must not borrow the local actor's membership, even when given the local scope.
    await f.db.insert(member).values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      userId: "outsider",
      role: "admin",
    });
    const admin = await createActor(f.db, {
      organizationId: f.orgA,
      type: "human",
      userId: "outsider",
    });
    const ownerAgent = await ownedAgent(f, "alice", "Owner assistant");
    const memberAgent = await ownedAgent(f, "bob", "Member assistant");
    const adminAgent = await ownedAgent(f, "outsider", "Admin assistant");
    const owner = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const record = await recordFixtures[type](owner);
    const access = await owner.requireAccess(record.entityId, "owner");
    expect(access.container.entityType).toBe(policy.container);
    if (policy.container === type) expect(access.container.entityId).toBe(record.entityId);
    else expect(access.container.entityId).not.toBe(record.entityId);

    async function matrix(
      phase: string,
      grant: PermissionLevel | null,
      enabled = true,
      adminGrant: PermissionLevel | null = null,
    ) {
      const memberLevel = policy.members ? "edit" : grant;
      const adminLevel = policy.members ? "owner" : adminGrant;
      const subjects = [
        ["owner", f.alice, f.orgA, "owner"],
        ["owner agent", ownerAgent.actorId, f.orgA, "owner"],
        ["member", f.bob, f.orgA, memberLevel],
        ["member agent", memberAgent.actorId, f.orgA, memberLevel],
        ["admin", admin.entityId, f.orgA, adminLevel],
        ["admin agent", adminAgent.actorId, f.orgA, adminLevel],
        ["foreign workspace", f.outsider, f.orgB, null],
        ["foreign actor in local scope", f.outsider, f.orgA, null],
      ] as const;
      for (const [name, actorId, organizationId, expected] of subjects)
        await checkReads(
          type,
          record.entityId,
          actorId,
          organizationId,
          expected,
          `${type}:${phase}:${name}`,
          enabled,
        );
    }

    await matrix("unshared", null);
    if (!policy.members) {
      for (const level of levels) {
        await f.forActor(f.alice).permissions.grant({
          entityId: access.container.entityId,
          actorEntityId: f.bob,
          level,
        });
        await matrix(`grant ${level}`, level);
      }
      await f.forActor(f.alice).permissions.grant({
        entityId: access.container.entityId,
        actorEntityId: admin.entityId,
        level: "comment",
      });
      await matrix("admin grant", "owner", true, "comment");
      await f.forActor(f.alice).permissions.revoke({
        entityId: access.container.entityId,
        actorEntityId: admin.entityId,
      });
      await matrix("admin revoked", "owner");
    }

    if (policy.app) {
      const app = and(
        eq(organizationApps.organizationId, f.orgA),
        eq(organizationApps.appId, policy.app),
      );
      await f.db.update(organizationApps).set({ enabled: false }).where(app);
      await matrix("app disabled", "owner", false);
      await f.db.delete(organizationApps).where(app);
      await matrix("app missing", "owner", false);
      await f.db.insert(organizationApps).values({
        organizationId: f.orgA,
        appId: policy.app,
        enabled: true,
      });
      await matrix("app restored", "owner");
    }

    if (!policy.members) {
      await f.forActor(f.alice).permissions.revoke({
        entityId: access.container.entityId,
        actorEntityId: f.bob,
      });
      await matrix("revoked", null);
    }
  }, 30_000);
}
