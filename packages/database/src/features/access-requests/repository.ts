import { atLeast } from "@substrate/contracts/access/levels";
import { shareableTypes } from "@substrate/contracts/agent-tools/tools";
import type { AccessDecision } from "@substrate/contracts/attention";
import { attentionHint, realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition, permissionActorEntityId } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { entityAppsEnabled } from "../../core/permissions/app-visibility";
import { entityGrants } from "../../core/permissions/schema";
import { readableJoinedEntity } from "../../core/permissions/visibility";
import type { PermissionLevel, RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { changeResourceAccess } from "../notifications/access-changes";
import { notify } from "../notifications/effects";
import { notifications } from "../notifications/schema";
import { accessRequests } from "./schema";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** Pending requests go only to people who can manage the container now. */
function pendingAccessRequests(ctx: RepositoryContext) {
  const requesterEntity = alias(entities, "access_requester_entity");
  return ctx.db
    .select({
      id: accessRequests.id,
      resourceEntityId: accessRequests.resourceEntityId,
      title: entities.title,
      requesterName: user.name,
      level: accessRequests.level,
      reason: accessRequests.reason,
      createdAt: accessRequests.createdAt,
    })
    .from(accessRequests)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, accessRequests.organizationId),
        eq(entities.entityId, accessRequests.resourceEntityId),
      ),
    )
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, accessRequests.organizationId),
        eq(actors.entityId, accessRequests.requesterActorEntityId),
        activeActorCondition(),
      ),
    )
    .innerJoin(user, eq(user.id, actors.userId))
    .innerJoin(
      requesterEntity,
      and(
        eq(requesterEntity.organizationId, actors.organizationId),
        eq(requesterEntity.entityId, actors.entityId),
        isNull(requesterEntity.deletedAt),
      ),
    )
    .where(
      and(
        eq(accessRequests.organizationId, ctx.scope.organizationId),
        eq(accessRequests.status, "pending"),
        eq(entities.accessEntityId, entities.entityId),
        isNull(entities.archivedAt),
        readableJoinedEntity(ctx.scope, entities, entities, "owner"),
      ),
    );
}

async function resourceOwners(ctx: RepositoryContext, resourceEntityId: string) {
  return ctx.db
    .select({ actorId: actors.entityId, userId: actors.userId })
    .from(entityGrants)
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, entityGrants.organizationId),
        eq(actors.entityId, entityGrants.actorEntityId),
        eq(actors.type, "human"),
        activeActorCondition(),
      ),
    )
    .where(
      and(
        eq(entityGrants.organizationId, ctx.scope.organizationId),
        eq(entityGrants.entityId, resourceEntityId),
        eq(entityGrants.level, "owner"),
      ),
    );
}

export function accessRequestRepository(context: RepositoryContext) {
  return {
    async request(input: { recordId: string; level: PermissionLevel; reason: string }) {
      return context.transaction(async (ctx) => {
        await ctx.requireActiveActor();
        const [requester] = await ctx.db
          .select({ id: actors.entityId })
          .from(actors)
          .where(
            and(
              eq(actors.organizationId, ctx.scope.organizationId),
              eq(actors.entityId, permissionActorEntityId(ctx.scope)),
              eq(actors.type, "human"),
              activeActorCondition(),
            ),
          );
        if (!requester) throw new AccessDeniedError();
        // This probe never returns resource metadata to the caller.
        const container = alias(entities, "requested_container");
        const [resource] = await ctx.db
          .select({ id: container.entityId })
          .from(entities)
          .innerJoin(
            container,
            and(
              eq(container.organizationId, entities.organizationId),
              eq(container.entityId, entities.accessEntityId),
            ),
          )
          .where(
            and(
              eq(entities.organizationId, ctx.scope.organizationId),
              eq(entities.entityId, input.recordId),
              isNull(entities.deletedAt),
              isNull(entities.archivedAt),
              isNull(container.deletedAt),
              isNull(container.archivedAt),
              inArray(container.entityType, shareableTypes),
              entityAppsEnabled(
                ctx.scope.organizationId,
                entities.entityType,
                ctx.scope.disabledApps,
              ),
              entityAppsEnabled(
                ctx.scope.organizationId,
                container.entityType,
                ctx.scope.disabledApps,
              ),
            ),
          );
        if (!resource) throw new AccessDeniedError();
        if (await ctx.actorCanAccess(requester.id, resource.id, input.level))
          return { status: "already_granted" as const, accessRequestId: null };
        const [created] = await ctx.db
          .insert(accessRequests)
          .values({
            organizationId: ctx.scope.organizationId,
            resourceEntityId: resource.id,
            requesterActorEntityId: requester.id,
            level: input.level,
            reason: input.reason,
          })
          .onConflictDoNothing()
          .returning();
        if (!created) {
          const [pending] = await ctx.db
            .select({ id: accessRequests.id, level: accessRequests.level })
            .from(accessRequests)
            .where(
              and(
                eq(accessRequests.organizationId, ctx.scope.organizationId),
                eq(accessRequests.resourceEntityId, resource.id),
                eq(accessRequests.requesterActorEntityId, requester.id),
                eq(accessRequests.status, "pending"),
              ),
            );
          if (!pending) throw new ConflictError("This request changed. Try again.");
          if (pending.level !== input.level)
            throw new ValidationError(
              `A request for ${pending.level} access is already pending. Wait for its decision before requesting a different level.`,
            );
          return { status: "pending" as const, accessRequestId: pending.id };
        }
        const owners = await resourceOwners(ctx, resource.id);
        if (!owners.length) throw new AccessDeniedError();
        await notify(
          ctx,
          [
            {
              kind: "access_requested",
              recipients: owners.map(({ actorId }) => ({ actorEntityId: actorId })),
            },
          ],
          { entityId: resource.id, eventKey: created.id },
          {
            accessRequestId: created.id,
            actor: {
              organizationId: ctx.scope.organizationId,
              entityId: requester.id,
            },
          },
        );
        return { status: "pending" as const, accessRequestId: created.id };
      });
    },
    async decide(id: string, decision: AccessDecision) {
      return context.transaction(async (ctx) => {
        const person = await ctx.requireActiveActor();
        if (person.type !== "human") throw new AccessDeniedError();
        const [request] = await ctx.db
          .select()
          .from(accessRequests)
          .where(
            and(
              eq(accessRequests.organizationId, ctx.scope.organizationId),
              eq(accessRequests.id, id),
            ),
          );
        if (!request) throw new AccessDeniedError();
        const access = await ctx.requireStructuralAccess(request.resourceEntityId, "owner");
        if (access.entity.accessEntityId !== access.entity.entityId)
          throw new ValidationError(
            "This resource moved. Request access to its new sharing container.",
          );
        if (access.entity.archivedAt)
          throw new ValidationError("Restore this resource before deciding access.");
        if (decision === "approve") await ctx.requireActiveActor(request.requesterActorEntityId);
        if (request.status !== "pending")
          throw new ConflictError("This access request was already decided.");
        const status = decision === "approve" ? ("approved" as const) : ("denied" as const);
        const [changed] = await ctx.db
          .update(accessRequests)
          .set({
            status,
            decidedAt: new Date(),
            decidedByActorEntityId: person.entityId,
          })
          .where(
            and(
              eq(accessRequests.organizationId, ctx.scope.organizationId),
              eq(accessRequests.id, id),
              eq(accessRequests.status, "pending"),
            ),
          )
          .returning({ id: accessRequests.id });
        if (!changed) throw new ConflictError("This access request was already decided.");
        let notified = false;
        if (decision === "approve") {
          // Never downgrade a grant given while the request was waiting.
          const [existing] = await ctx.db
            .select({ level: entityGrants.level })
            .from(entityGrants)
            .where(
              and(
                eq(entityGrants.organizationId, ctx.scope.organizationId),
                eq(entityGrants.entityId, request.resourceEntityId),
                eq(entityGrants.actorEntityId, request.requesterActorEntityId),
              ),
            );
          if (!atLeast(existing?.level, request.level))
            notified = !!(await changeResourceAccess(ctx, access, {
              actorEntityId: request.requesterActorEntityId,
              level: request.level,
            }));
        }
        if (!notified)
          await notify(
            ctx,
            [
              {
                kind: decision === "approve" ? "access_granted" : "access_denied",
                recipients: [{ actorEntityId: request.requesterActorEntityId }],
              },
            ],
            { entityId: request.resourceEntityId, eventKey: `${id}:decision` },
            {
              accessRequestId: id,
              actor: {
                organizationId: ctx.scope.organizationId,
                entityId: person.entityId,
              },
            },
          );
        await ctx.db
          .update(notifications)
          .set({ readAt: sql`now()` })
          .where(
            and(
              eq(notifications.organizationId, ctx.scope.organizationId),
              eq(notifications.entityId, request.resourceEntityId),
              eq(notifications.eventKey, id),
              eq(notifications.kind, "access_requested"),
              isNull(notifications.readAt),
            ),
          );
        for (const owner of await resourceOwners(ctx, request.resourceEntityId)) {
          if (owner.userId) ctx.effects.hint(attentionHint(owner.userId, ctx.scope.organizationId));
          ctx.effects.hint({
            audience: realtimeKeys.actor(ctx.scope.organizationId, owner.actorId),
            domain: "notifications",
            scope: "read",
          });
        }
        return { status };
      });
    },
    list: () => pendingAccessRequests(context).orderBy(desc(accessRequests.createdAt)).limit(100),
  };
}
