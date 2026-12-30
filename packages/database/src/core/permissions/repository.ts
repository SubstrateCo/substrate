import { atLeast, permissionLevels, shareLevels } from "@substrate/contracts/access/levels";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { ConflictError, ValidationError } from "../../errors";
import { activeActorCondition } from "../actors/access";
import { actors } from "../actors/schema";
import { entities } from "../entities/schema";
import type { DatabaseExecutor } from "../executor";
import {
  RepositoryContext,
  type AccessOptions,
  type AuthorizedAccess,
  type PermissionLevel,
} from "../repository-context";
import { entityGrants } from "./schema";
import { entityAccessLevel, isMemberEdited } from "./visibility";
import { and, eq, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

function otherActiveOwner(
  organizationId: string,
  entityId: string,
  actorEntityId: string | typeof entityGrants.actorEntityId,
) {
  const grant = alias(entityGrants, "other_owner_grant");
  const actor = alias(actors, "other_owner_actor");
  const entity = alias(entities, "other_owner_entity");
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${entityGrants} AS "other_owner_grant"
    JOIN ${actors} AS "other_owner_actor" ON ${actor.organizationId} = ${grant.organizationId}
      AND ${actor.entityId} = ${grant.actorEntityId}
      AND ${activeActorCondition(actor)}
    JOIN ${entities} AS "other_owner_entity" ON ${entity.organizationId} = ${actor.organizationId}
      AND ${entity.entityId} = ${actor.entityId}
      AND ${entity.deletedAt} IS NULL
    WHERE ${grant.organizationId} = ${organizationId}
      AND ${grant.entityId} = ${entityId}
      AND ${grant.level} = 'owner'
      AND ${grant.actorEntityId} <> ${actorEntityId}
  )`;
}

export function lastActiveOwnerCondition(organizationId: string, entityId: string) {
  return sql<boolean>`CASE WHEN ${entityGrants.level} = 'owner'
    THEN NOT ${otherActiveOwner(organizationId, entityId, entityGrants.actorEntityId)}
    ELSE false END`;
}

/** The grants set on an access container. The caller authorizes the container. */
export function containerGrants(db: DatabaseExecutor, organizationId: string, entityId: string) {
  return db
    .select({
      actorEntityId: entityGrants.actorEntityId,
      level: entityGrants.level,
      isLastActiveOwner: lastActiveOwnerCondition(organizationId, entityId),
    })
    .from(entityGrants)
    .where(
      and(eq(entityGrants.organizationId, organizationId), eq(entityGrants.entityId, entityId)),
    );
}

function directGrant(organizationId: string, entityId: string, actorEntityId: string) {
  return and(
    eq(entityGrants.organizationId, organizationId),
    eq(entityGrants.entityId, entityId),
    eq(entityGrants.actorEntityId, actorEntityId),
  );
}

async function directGrantLevel(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"owner">,
  actorEntityId: string,
) {
  const [grant] = await ctx.db
    .select({ level: entityGrants.level })
    .from(entityGrants)
    .where(directGrant(ctx.scope.organizationId, access.entity.entityId, actorEntityId));
  return grant?.level;
}

/** Preview the same access calculation with only this person's direct grant omitted. */
export async function accessWithoutGrant(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"owner">,
  actorEntityId: string,
) {
  const { organizationId } = ctx.scope;
  const entityId = access.entity.entityId;
  const level = entityAccessLevel({ organizationId, actorEntityId }, entityId, {
    withoutGrant: true,
  });
  const [grant] = await ctx.db
    .select({ remainingLevel: sql<PermissionLevel | null>`${level}` })
    .from(entityGrants)
    .where(directGrant(organizationId, entityId, actorEntityId));
  if (!grant) throw new ConflictError("Direct access changed. Review access again.");
  return grant.remainingLevel;
}

export function requireShareLevel(type: EntityType, level: PermissionLevel) {
  const levels = shareLevels(type);
  if (!levels.length) throw new ValidationError("This record cannot be shared directly.");
  if (!levels.includes(level))
    throw new ValidationError(`Unsupported access level. Choose one of: ${levels.join(", ")}.`);
}

export type PermissionChange = { actorEntityId: string } & (
  | { level?: PermissionLevel; minimum?: never }
  | { level: PermissionLevel; minimum: true }
);

export async function changePermission(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"owner">,
  input: PermissionChange,
) {
  const { db: tx, scope } = ctx;
  const { entity } = access;
  const entityId = entity.entityId;
  if (entity.accessEntityId !== entityId)
    throw new ValidationError("This record inherits its access. Share its parent instead.");
  if (isMemberEdited(entity.entityType))
    throw new ValidationError("Everyone in the organization can already edit this record.");
  if (input.level !== undefined) {
    // Internal grants also back calendars and channels, outside direct resource sharing.
    if (recordTypes[entity.entityType].share) requireShareLevel(entity.entityType, input.level);
    else if (!permissionLevels.includes(input.level))
      throw new ValidationError("Unknown permission level.");
  }
  let existing: PermissionLevel | undefined;
  if (input.minimum) {
    existing = await directGrantLevel(ctx, access, input.actorEntityId);
    if (atLeast(existing, input.level)) return;
  }
  if (input.level) {
    const target = await ctx.requireActiveActor(input.actorEntityId);
    if (target.type !== "human")
      throw new ValidationError("Agents use their owner's access. Share with the owner instead.");
  }
  if (!input.minimum) existing = await directGrantLevel(ctx, access, input.actorEntityId);
  if (existing === input.level) return;
  if (existing === "owner") {
    const [owners] = await tx.execute<{ remaining: boolean }>(sql`
      SELECT ${otherActiveOwner(scope.organizationId, entityId, input.actorEntityId)} AS remaining
    `);
    if (!owners?.remaining) throw new ValidationError("Cannot remove or downgrade the last owner.");
  }
  if (input.level) {
    const upsert = tx
      .insert(entityGrants)
      .values({
        organizationId: scope.organizationId,
        entityId,
        actorEntityId: input.actorEntityId,
        level: input.level,
      })
      .onConflictDoUpdate({
        target: [entityGrants.organizationId, entityGrants.entityId, entityGrants.actorEntityId],
        set: { level: input.level },
        setWhere: input.minimum ? lt(entityGrants.level, input.level) : undefined,
      });
    if (input.minimum) {
      const [changed] = await upsert.returning({ level: entityGrants.level });
      if (!changed) return;
    } else await upsert;
  } else {
    await tx
      .delete(entityGrants)
      .where(directGrant(scope.organizationId, entityId, input.actorEntityId));
  }
  ctx.effects.hint({
    audience: realtimeKeys.actor(scope.organizationId, input.actorEntityId),
    domain: "access",
  });
  const readers = realtimeKeys.entity(scope.organizationId, entityId);
  ctx.effects.hint(
    entity.entityType === "project"
      ? { audience: readers, domain: "tasks", projectId: entityId }
      : { audience: readers, domain: "access" },
  );
  return { before: existing ?? null, after: input.level ?? null };
}

type GrantTarget = AccessOptions & { entityId: string; actorEntityId: string };

export function permissionRepository(context: RepositoryContext, changeAccess = changePermission) {
  function change({ entityId, actorEntityId, type }: GrantTarget, level?: PermissionLevel) {
    return context.transaction(async (ctx) => {
      const access = await ctx.requireStructuralAccess(entityId, "owner", { type });
      await changeAccess(ctx, access, { actorEntityId, level });
    });
  }

  return {
    grant(input: GrantTarget & { level: PermissionLevel }) {
      return change(input, input.level);
    },
    revoke(input: GrantTarget) {
      return change(input);
    },
  };
}
