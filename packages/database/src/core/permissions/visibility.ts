import {
  containerSharing,
  recordTypes,
  rootTypesWithSharing,
  type EntityType,
  type RecordType,
} from "@substrate/contracts/records";

import { activeActorCondition, permissionActorEntityId } from "../actors/access";
import { actors } from "../actors/schema";
import { userAgents } from "../actors/user-agents.schema";
import { entities } from "../entities/schema";
import { adminRoleCondition } from "../organizations/roles";
import { member } from "../organizations/schema";
import type { ActorScope, PermissionLevel } from "../repository-context";
import { entityAppsEnabled, type DisabledApps } from "./app-visibility";
import { entityGrants } from "./schema";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

type ScopeExpression = Parameters<typeof permissionActorEntityId>[0] & {
  disabledApps?: DisabledApps;
};

const permissionLevelLiterals = {
  view: "'view'::permission_level",
  comment: "'comment'::permission_level",
  edit: "'edit'::permission_level",
  owner: "'owner'::permission_level",
} as const satisfies Record<PermissionLevel, string>;

function permissionLevelLiteral(level: PermissionLevel) {
  if (!Object.hasOwn(permissionLevelLiterals, level)) {
    throw new Error(`Invalid permission level: ${String(level)}`);
  }
  return sql.raw(permissionLevelLiterals[level]);
}

function typeList(types: readonly EntityType[]) {
  return sql.raw(types.length ? types.map((type) => `'${type}'`).join(", ") : "NULL");
}
const memberEditedTypes = typeList(rootTypesWithSharing("members"));

export function isMemberEdited(type: EntityType) {
  return containerSharing(type) === "members";
}

/** The root types whose containers can hold a record of the type: its own and its parents'. */
function containerTypes(type: EntityType, seen = new Set<EntityType>()): Set<EntityType> {
  if (seen.has(type)) return seen;
  const rule: RecordType = recordTypes[type];
  if (rule.sharing) seen.add(type);
  return rule.parent ? containerTypes(rule.parent, seen) : seen;
}

function organizationMemberCondition(scope: ScopeExpression, { admin }: { admin: boolean }) {
  return sql`EXISTS (
    SELECT 1 FROM ${actors} oa
    JOIN ${member} om ON om.organization_id = oa.organization_id AND om.user_id = oa.user_id
    WHERE oa.organization_id = ${scope.organizationId} AND oa.entity_id = ${permissionActorEntityId(scope)}
      AND oa.type = 'human' AND oa.disabled_at IS NULL
      ${admin ? sql`AND ${adminRoleCondition(sql`om.role`)}` : sql``}
  )`;
}

const scopeActor = alias(actors, "scope_actor");
export function activeScopeActorCondition(scope: ScopeExpression) {
  return sql`EXISTS (
    SELECT 1 FROM ${actors} scope_actor
    JOIN ${entities} scope_actor_entity ON scope_actor_entity.organization_id = scope_actor.organization_id
      AND scope_actor_entity.entity_id = scope_actor.entity_id AND scope_actor_entity.deleted_at IS NULL
    WHERE scope_actor.organization_id = ${scope.organizationId}
      AND scope_actor.entity_id = ${scope.actorEntityId}::uuid AND ${activeActorCondition(scopeActor)}
  )`;
}

export function organizationAdminCondition(scope: ScopeExpression) {
  return organizationMemberCondition(scope, { admin: true });
}

/**
 * Computes the effective permission level for an already-joined container and grant row, avoiding
 * a correlated re-join of `entities` and `activeScopeActorCondition` inside `authorizeAll`.
 */
export function inlineContainerAccessLevel(
  scope: ScopeExpression,
  container: Pick<JoinedContainerColumns, "entityType" | "workspaceLevel">,
  grantLevel: SQLWrapper,
) {
  return sql<PermissionLevel | null>`CASE WHEN ${container.entityType} IN (${memberEditedTypes})
    THEN CASE WHEN ${organizationAdminCondition(scope)} THEN 'owner'::permission_level
      WHEN ${organizationMemberCondition(scope, { admin: false })} THEN 'edit'::permission_level END
    ELSE greatest(${grantLevel}, ${container.workspaceLevel}) END`;
}

export interface JoinedEntityColumns {
  organizationId: SQLWrapper;
  entityId: SQLWrapper;
  entityType: SQLWrapper;
  deletedAt: SQLWrapper;
}

type JoinedContainerColumns = JoinedEntityColumns & { workspaceLevel: SQLWrapper };

// Callers validate active membership (including the human behind an agent).
function grantOrWorkspace(workspaceLevel: SQLWrapper, granted: SQL, minimum: PermissionLevel) {
  if (minimum === "owner") return granted;
  return sql`(coalesce(${workspaceLevel} >= ${permissionLevelLiteral(minimum)}, false) OR ${granted})`;
}

function joinedEntityAccessBranches(
  container: JoinedContainerColumns,
  minimum: PermissionLevel,
  types: readonly EntityType[] | undefined,
  permissionActorId: () => SQLWrapper,
  memberCondition: () => SQLWrapper,
  grantLevel?: SQLWrapper,
) {
  const hasGrant = !types || types.some((type) => !isMemberEdited(type));
  const hasMember = !types || types.some((type) => isMemberEdited(type));
  const branches: SQL[] = [];
  if (hasGrant) {
    const granted = grantLevel
      ? sql`${grantLevel} >= ${permissionLevelLiteral(minimum)}`
      : sql`EXISTS (
      SELECT 1 FROM ${entityGrants} g
      WHERE g.organization_id = ${container.organizationId}
        AND g.entity_id = ${container.entityId}
        AND g.actor_entity_id = ${permissionActorId()}
        AND g.level >= ${permissionLevelLiteral(minimum)}
    )`;
    branches.push(
      sql`(${container.entityType} NOT IN (${memberEditedTypes}) AND ${grantOrWorkspace(container.workspaceLevel, granted, minimum)})`,
    );
  }
  if (hasMember)
    branches.push(
      sql`(${container.entityType} IN (${memberEditedTypes}) AND ${memberCondition()})`,
    );
  return branches;
}

/**
 * Visibility predicate for queries where the entity and its access container are already joined.
 * Avoids re-joining `entities` twice per row inside `readableCondition`.
 */
export function readableJoinedEntity(
  scope: ScopeExpression,
  entity: JoinedEntityColumns,
  container: JoinedContainerColumns,
  minimum: PermissionLevel = "view",
  types?: readonly EntityType[],
) {
  const branches = joinedEntityAccessBranches(
    container,
    minimum,
    types,
    () => permissionActorEntityId(scope),
    () => organizationMemberCondition(scope, { admin: minimum === "owner" }),
  );
  if (!branches.length) return sql`false`;
  return sql`(${activeScopeActorCondition(scope)}
    AND ${container.organizationId} = ${scope.organizationId}
    AND ${entity.deletedAt} IS NULL
    AND ${container.deletedAt} IS NULL
    AND ${entityAppsEnabled(scope.organizationId, entity.entityType, scope.disabledApps)}
    AND (${sql.join(branches, sql` OR `)}))`;
}

/**
 * Visibility predicate for `searchRecords` where `rec` and its container `loc` are already joined.
 */
export function readableSearchEntity(
  scope: ActorScope,
  types: readonly EntityType[],
  minimum: PermissionLevel = "view",
) {
  return readableJoinedEntity(
    scope,
    {
      organizationId: sql`rec.organization_id`,
      entityId: sql`rec.entity_id`,
      entityType: sql`rec.entity_type`,
      deletedAt: sql`rec.deleted_at`,
    },
    {
      organizationId: sql`loc.organization_id`,
      entityId: sql`loc.entity_id`,
      entityType: sql`loc.entity_type`,
      deletedAt: sql`loc.deleted_at`,
      workspaceLevel: sql`loc.workspace_level`,
    },
    minimum,
    types,
  );
}

/**
 * The record is in a grant-shared container, one that can hold its type when the type is given,
 * and the actor has direct or workspace access. It probes one record, so its work does not grow with the
 * actor's other records.
 */
function grantReachesCondition(
  scope: ScopeExpression,
  entityId: SQLWrapper,
  minimum: PermissionLevel,
  type?: EntityType,
) {
  const containers = type
    ? sql`IN (${typeList([...containerTypes(type)].filter((root) => !isMemberEdited(root)))})`
    : sql`NOT IN (${memberEditedTypes})`;
  return sql`EXISTS (
    SELECT 1 FROM ${entities} ge
    JOIN ${entities} gc ON gc.organization_id = ge.organization_id AND gc.entity_id = ge.access_entity_id
      AND gc.deleted_at IS NULL AND gc.entity_type ${containers}
    LEFT JOIN ${entityGrants} gg ON gg.organization_id = gc.organization_id AND gg.entity_id = gc.entity_id
      AND gg.actor_entity_id = ${permissionActorEntityId(scope)}
    WHERE ge.organization_id = ${scope.organizationId} AND ge.entity_id = ${entityId}
      AND greatest(gg.level, gc.workspace_level) >= ${permissionLevelLiteral(minimum)}
      AND ge.deleted_at IS NULL ${type ? sql`AND ge.entity_type = ${type}` : sql``}
      AND ${entityAppsEnabled(scope.organizationId, sql`ge.entity_type`, scope.disabledApps)}
  )`;
}

function memberReachesCondition(
  scope: ScopeExpression,
  entityId: SQLWrapper,
  minimum: PermissionLevel,
  type?: EntityType,
) {
  return sql`(${organizationMemberCondition(scope, { admin: minimum === "owner" })} AND EXISTS (
    SELECT 1 FROM ${entities} re
    JOIN ${entities} rc ON rc.organization_id = re.organization_id AND rc.entity_id = re.access_entity_id
      AND rc.deleted_at IS NULL
    WHERE re.organization_id = ${scope.organizationId} AND re.entity_id = ${entityId}
      AND re.deleted_at IS NULL AND rc.entity_type IN (${memberEditedTypes})
      ${type ? sql`AND re.entity_type = ${type}` : sql``}
      AND ${entityAppsEnabled(scope.organizationId, sql`re.entity_type`, scope.disabledApps)}
  ))`;
}

export function readableCondition(
  scope: ScopeExpression,
  entityId: SQLWrapper,
  minimum: PermissionLevel = "view",
  type?: EntityType,
) {
  const checks = type
    ? [isMemberEdited(type) ? memberReachesCondition : grantReachesCondition]
    : [grantReachesCondition, memberReachesCondition];
  const branches = checks.map((check) => check(scope, entityId, minimum, type));
  return sql`(${activeScopeActorCondition(scope)} AND (${sql.join(branches, sql` OR `)}))`;
}

/**
 * Single-actor counterpart to `entityReaders` for column-bound background/queue SQL predicates
 * where organization and actor come from table columns rather than a `RepositoryContext`.
 */
export function actorCanReadEntity(scope: ScopeExpression, entityId: SQLWrapper) {
  return readableCondition(scope, entityId, "view");
}

export function entityReaders(
  organizationId: string | SQLWrapper,
  entityId: SQLWrapper | string,
  disabledApps?: DisabledApps,
) {
  return sql`WITH target AS (
    SELECT rc.entity_id, (rc.entity_type IN (${memberEditedTypes}) OR rc.workspace_level IS NOT NULL) AS all_members
    FROM ${entities} re
    JOIN ${entities} rc ON rc.organization_id = re.organization_id AND rc.entity_id = re.access_entity_id
      AND rc.deleted_at IS NULL
    WHERE re.organization_id = ${organizationId} AND re.entity_id = ${entityId}
      AND re.deleted_at IS NULL AND ${entityAppsEnabled(organizationId, sql`re.entity_type`, disabledApps)}
  )
  SELECT ra.entity_id FROM ${actors} ra
  JOIN ${entities} ae ON ae.organization_id = ra.organization_id AND ae.entity_id = ra.entity_id AND ae.deleted_at IS NULL
  JOIN ${member} rm ON rm.organization_id = ra.organization_id AND rm.user_id = ra.user_id
  WHERE ra.organization_id = ${organizationId} AND ra.type = 'human' AND ra.disabled_at IS NULL
    AND EXISTS (SELECT 1 FROM target WHERE all_members)
  UNION ALL
  SELECT ra.entity_id FROM target t
  JOIN ${entityGrants} rg ON rg.organization_id = ${organizationId} AND rg.entity_id = t.entity_id
  JOIN ${actors} ra ON ra.organization_id = rg.organization_id AND ra.entity_id = rg.actor_entity_id
    AND ra.type = 'human' AND ra.disabled_at IS NULL
  JOIN ${entities} ae ON ae.organization_id = ra.organization_id AND ae.entity_id = ra.entity_id AND ae.deleted_at IS NULL
  JOIN ${member} rm ON rm.organization_id = ra.organization_id AND rm.user_id = ra.user_id
  WHERE NOT t.all_members`;
}

export function entityAccessLevel(
  scope: ScopeExpression,
  entityId: SQLWrapper | string,
  { apps = true, withoutGrant = false }: { apps?: boolean; withoutGrant?: boolean } = {},
) {
  return sql`(SELECT ${inlineContainerAccessLevel(scope, { entityType: sql`c.entity_type`, workspaceLevel: sql`c.workspace_level` }, sql`g.level`)}
    FROM ${entities} e
    JOIN ${entities} c ON c.organization_id = e.organization_id AND c.entity_id = e.access_entity_id
      AND c.deleted_at IS NULL
    LEFT JOIN ${entityGrants} g ON g.organization_id = c.organization_id AND g.entity_id = c.entity_id
      AND g.actor_entity_id = ${permissionActorEntityId(scope)}
      ${withoutGrant ? sql`AND false` : sql``}
    WHERE e.organization_id = ${scope.organizationId} AND e.entity_id = ${entityId}
      AND e.deleted_at IS NULL AND ${activeScopeActorCondition(scope)}
      ${apps ? sql`AND ${entityAppsEnabled(scope.organizationId, sql`e.entity_type`, scope.disabledApps)}` : sql``})`;
}

/**
 * Resolves a human user's active memberships and actors across several workspaces in one CTE body,
 * verifying membership, non-disabled human actor, and non-deleted actor entity once per workspace.
 */
export function activeHumanWorkspacesQuery(
  userId: string,
  organizationIds: readonly string[],
  actorEntityIds: readonly string[],
) {
  return sql`
    SELECT w.organization_id, w.actor_entity_id,
      (${adminRoleCondition(sql`m.role`)}) AS is_admin,
      m.created_at AS member_created_at
    FROM unnest(${sql.param(organizationIds)}::text[], ${sql.param(actorEntityIds)}::uuid[])
      AS w(organization_id, actor_entity_id)
    JOIN ${actors} a ON a.organization_id = w.organization_id
      AND a.entity_id = w.actor_entity_id
      AND a.type = 'human' AND a.disabled_at IS NULL AND a.user_id = ${userId}
    JOIN ${entities} ae ON ae.organization_id = a.organization_id
      AND ae.entity_id = a.entity_id AND ae.deleted_at IS NULL
    JOIN ${member} m ON m.organization_id = a.organization_id AND m.user_id = a.user_id
  `;
}

/**
 * Resolves one active actor's effective permission actor, human membership, admin flag, and
 * membership timestamp once per statement so downstream visibility checks avoid repeating
 * `activeScopeActorCondition`, `permissionActorEntityId`, and `organizationMemberCondition`.
 */
export function viewerAccessQuery(scope: { organizationId: string; actorEntityId: string }) {
  const pa = alias(actors, "va_actor");
  return sql`
    SELECT va_actor.entity_id AS actor_entity_id,
      coalesce(ph.entity_id, va_actor.entity_id) AS permission_actor_id,
      (hm.id IS NOT NULL) AS is_member,
      (hm.id IS NOT NULL AND ${adminRoleCondition(sql`hm.role`)}) AS is_admin,
      hm.created_at AS member_created_at
    FROM ${actors} va_actor
    JOIN ${entities} va_entity ON va_entity.organization_id = va_actor.organization_id
      AND va_entity.entity_id = va_actor.entity_id AND va_entity.deleted_at IS NULL
    LEFT JOIN ${userAgents} va_agent ON va_actor.type = 'agent' AND va_agent.id = va_actor.user_agent_id
    LEFT JOIN ${actors} ph ON va_actor.type = 'agent'
      AND ph.organization_id = va_actor.organization_id
      AND ph.user_id = va_agent.user_id AND ph.type = 'human'
    LEFT JOIN ${actors} ha ON ha.organization_id = va_actor.organization_id
      AND ha.entity_id = coalesce(ph.entity_id, va_actor.entity_id)
      AND ha.type = 'human' AND ha.disabled_at IS NULL
    LEFT JOIN ${member} hm ON hm.organization_id = ha.organization_id AND hm.user_id = ha.user_id
    WHERE va_actor.organization_id = ${scope.organizationId}
      AND va_actor.entity_id = ${scope.actorEntityId}::uuid
      AND ${activeActorCondition(pa)}
  `;
}

export interface PrecomputedAccessColumns {
  organizationId: SQLWrapper;
  permissionActorId: SQLWrapper;
  isMember: SQLWrapper;
  isAdmin: SQLWrapper;
  disabledTypesRef: SQLWrapper;
  multiWorkspace?: boolean;
}

function appAllowedFromCte(
  access: PrecomputedAccessColumns,
  organizationId: SQLWrapper,
  entityType: SQLWrapper,
) {
  return sql`NOT EXISTS (
    SELECT 1 FROM ${access.disabledTypesRef} dt WHERE dt.entity_type = ${entityType}
      ${access.multiWorkspace ? sql`AND dt.organization_id = ${organizationId}` : sql``}
  )`;
}

/**
 * Visibility predicate for an already-joined entity and access container, reusing precomputed
 * viewer/workspace access and disabled-app CTEs.
 * Optional joined columns must come from the viewer's container grant and the entity's disabled
 * type. They retain a caller's existing joins instead of adding correlated probes.
 */
export function precomputedJoinedEntityReadable(
  access: PrecomputedAccessColumns,
  entity: JoinedEntityColumns,
  container: JoinedContainerColumns,
  minimum: PermissionLevel = "view",
  types?: readonly EntityType[],
  joined?: { grantLevel: SQLWrapper; disabledEntityType: SQLWrapper },
) {
  const branches = joinedEntityAccessBranches(
    container,
    minimum,
    types,
    () => access.permissionActorId,
    () => (minimum === "owner" ? access.isAdmin : access.isMember),
    joined?.grantLevel,
  );
  if (!branches.length) return sql`false`;
  return sql`(${entity.entityId} IS NOT NULL
    AND ${access.isMember}
    AND ${container.organizationId} = ${access.organizationId}
    AND ${container.entityId} IS NOT NULL
    AND ${entity.deletedAt} IS NULL
    AND ${container.deletedAt} IS NULL
    AND ${
      joined
        ? sql`${joined.disabledEntityType} IS NULL`
        : appAllowedFromCte(access, entity.organizationId, entity.entityType)
    }
    AND (${sql.join(branches, sql` OR `)}))`;
}

/**
 * Visibility predicate for an entity ID column, reusing precomputed viewer/workspace access and
 * disabled-app CTEs with a single `entities` + container join.
 */
export function precomputedEntityReadable(
  access: PrecomputedAccessColumns,
  entityId: SQLWrapper,
  minimum: PermissionLevel = "view",
  allowedTypes?: readonly EntityType[],
) {
  const allowed = allowedTypes ? sql`AND re.entity_type IN (${typeList(allowedTypes)})` : sql``;
  const branches = joinedEntityAccessBranches(
    {
      organizationId: sql`rc.organization_id`,
      entityId: sql`rc.entity_id`,
      entityType: sql`rc.entity_type`,
      deletedAt: sql`rc.deleted_at`,
      workspaceLevel: sql`rc.workspace_level`,
    },
    minimum,
    allowedTypes,
    () => access.permissionActorId,
    () => (minimum === "owner" ? access.isAdmin : access.isMember),
  );
  if (!branches.length) return sql`false`;
  return sql`EXISTS (
    SELECT 1 FROM ${entities} re
    JOIN ${entities} rc ON rc.organization_id = re.organization_id
      AND rc.entity_id = re.access_entity_id AND rc.deleted_at IS NULL
    WHERE re.organization_id = ${access.organizationId}
      AND ${access.isMember}
      AND re.entity_id = ${entityId}
      AND re.deleted_at IS NULL
      ${allowed}
      AND ${appAllowedFromCte(access, sql`re.organization_id`, sql`re.entity_type`)}
      AND (${sql.join(branches, sql` OR `)})
  )`;
}
