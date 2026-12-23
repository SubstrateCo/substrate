import { realtimeKeys } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { ValidationError } from "../../errors";
import { activeActorCondition } from "../actors/access";
import { actors } from "../actors/schema";
import { entities } from "../entities/schema";
import type { DatabaseExecutor } from "../executor";
import {
  RepositoryContext,
  type AuthorizedAccess,
  type PermissionLevel,
} from "../repository-context";
import { entityGrants, permissionLevel } from "./schema";
import { isMemberEdited } from "./visibility";
import { and, eq, sql } from "drizzle-orm";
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

/** Server facts for sharing controls. Write transactions recheck the same owner rule. */
export function lastActiveOwnerCondition(organizationId: string, entityId: string) {
  return sql<boolean>`${entityGrants.level} = 'owner' AND NOT ${otherActiveOwner(organizationId, entityId, entityGrants.actorEntityId)}`;
}

export function containerAccessGrants(
  db: DatabaseExecutor,
  organizationId: string,
  entityId: string,
) {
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

/** The grants set on an access container. The caller authorizes the container. */
export function containerGrants(db: DatabaseExecutor, organizationId: string, entityId: string) {
  return db
    .select({ actorEntityId: entityGrants.actorEntityId, level: entityGrants.level })
    .from(entityGrants)
    .where(
      and(eq(entityGrants.organizationId, organizationId), eq(entityGrants.entityId, entityId)),
    );
}

function requirePermissionLevel(level: PermissionLevel) {
  if (!permissionLevel.enumValues.includes(level))
    throw new ValidationError("Unknown permission level.");
}

export async function changePermission(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"owner">,
  input: { actorEntityId: string; level?: PermissionLevel },
) {
  if (input.level !== undefined) requirePermissionLevel(input.level);
  const { db: tx, scope } = ctx;
  const { entity } = access;
  const entityId = entity.entityId;
  if (entity.accessEntityId !== entityId)
    throw new ValidationError("This record inherits its access. Share its parent instead.");
  if (isMemberEdited(entity.entityType))
    throw new ValidationError("Everyone in the organization can already edit this record.");
  if (input.level) {
    const target = await ctx.requireActiveActor(input.actorEntityId);
    if (target.type !== "human")
      throw new ValidationError("Agents use their owner's access. Share with the owner instead.");
  }
  const target = and(
    eq(entityGrants.organizationId, scope.organizationId),
    eq(entityGrants.entityId, entityId),
    eq(entityGrants.actorEntityId, input.actorEntityId),
  );
  const [existing] = await tx
    .select({ level: entityGrants.level })
    .from(entityGrants)
    .where(target);
  if (existing?.level === input.level) return;
  if (existing?.level === "owner") {
    const [owners] = await tx.execute<{ remaining: boolean }>(sql`
      SELECT ${otherActiveOwner(scope.organizationId, entityId, input.actorEntityId)} AS remaining
    `);
    if (!owners?.remaining) throw new ValidationError("Cannot remove or downgrade the last owner.");
  }
  if (input.level) {
    await tx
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
      });
  } else {
    await tx.delete(entityGrants).where(target);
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
  return { before: existing?.level ?? null, after: input.level ?? null };
}

export function permissionRepository(context: RepositoryContext, changeAccess = changePermission) {
  function change(input: {
    entityId: string;
    actorEntityId: string;
    level?: PermissionLevel;
    type?: EntityType | readonly EntityType[];
  }) {
    return context.transaction(async (ctx) => {
      const access = await ctx.requireStructuralAccess(input.entityId, "owner", {
        type: input.type,
      });
      await changeAccess(ctx, access, input);
    });
  }

  return {
    grant(input: {
      entityId: string;
      actorEntityId: string;
      level: PermissionLevel;
      type?: EntityType | readonly EntityType[];
    }) {
      return change({
        entityId: input.entityId,
        actorEntityId: input.actorEntityId,
        level: input.level,
        type: input.type,
      });
    },
    revoke(input: {
      entityId: string;
      actorEntityId: string;
      type?: EntityType | readonly EntityType[];
    }) {
      return change({
        entityId: input.entityId,
        actorEntityId: input.actorEntityId,
        type: input.type,
      });
    },
  };
}
