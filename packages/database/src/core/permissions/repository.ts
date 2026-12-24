import { realtimeKeys } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { ConflictError, ValidationError } from "../../errors";
import { activeActorCondition } from "../actors/access";
import { actors } from "../actors/schema";
import { entities } from "../entities/schema";
import type { DatabaseExecutor } from "../executor";
import {
  RepositoryContext,
  type AuthorizedAccess,
  type PermissionLevel,
} from "../repository-context";
import { permissionLevel } from "./level";
import { entityGrants } from "./schema";
import { entityAccessLevel, isMemberEdited } from "./visibility";
import { and, eq, sql } from "drizzle-orm";

/** The grants set on an access container. The caller authorizes the container. */
export function containerGrants(db: DatabaseExecutor, organizationId: string, entityId: string) {
  return db
    .select({ actorEntityId: entityGrants.actorEntityId, level: entityGrants.level })
    .from(entityGrants)
    .where(
      and(eq(entityGrants.organizationId, organizationId), eq(entityGrants.entityId, entityId)),
    );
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
    .where(
      and(
        eq(entityGrants.organizationId, organizationId),
        eq(entityGrants.entityId, entityId),
        eq(entityGrants.actorEntityId, actorEntityId),
      ),
    );
  if (!grant) throw new ConflictError("Direct access changed. Review access again.");
  return grant.remainingLevel;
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
      SELECT EXISTS (
        SELECT 1 FROM ${entityGrants}
        JOIN ${actors} ON ${actors.organizationId} = ${entityGrants.organizationId}
          AND ${actors.entityId} = ${entityGrants.actorEntityId}
          AND ${activeActorCondition(actors)}
        JOIN ${entities} ON ${entities.organizationId} = ${actors.organizationId}
          AND ${entities.entityId} = ${actors.entityId}
          AND ${entities.deletedAt} IS NULL
        WHERE ${entityGrants.organizationId} = ${scope.organizationId}
          AND ${entityGrants.entityId} = ${entityId}
          AND ${entityGrants.level} = 'owner'
          AND ${entityGrants.actorEntityId} <> ${input.actorEntityId}
      ) AS remaining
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
