import type { AudienceChange } from "@substrate/contracts/access/audience";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { shareableTypes } from "@substrate/contracts/records";

import { workspacePeople } from "../../core/actors/people";
import { entities } from "../../core/entities/schema";
import { containerGrants } from "../../core/permissions/repository";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { interfaceRepository, requireSources } from "../interfaces/repository";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

async function requireAssignedReaders(ctx: RepositoryContext, projectId: string) {
  const rows = await ctx.db
    .selectDistinct({ id: entities.responsibleActorEntityId })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.accessEntityId, projectId),
        eq(entities.entityType, "task"),
        isNull(entities.deletedAt),
        isNotNull(entities.responsibleActorEntityId),
      ),
    );
  const ids = rows.map(({ id }) => id!);
  if ((await ctx.actorsWithAccess(ids, projectId, "view")).size !== ids.length)
    throw new ValidationError(
      "Give all assignees direct access or reassign their tasks before making the project private.",
    );
}

export function audienceRepository(context: RepositoryContext) {
  return {
    async audience(entityId: string) {
      const { entity } = await context.requireAccess(entityId, "view", { type: shareableTypes });
      if (entity.accessEntityId !== entityId)
        throw new ValidationError("Manage general access on the parent folder.");
      if (entity.entityType === "interface") {
        const members = await containerGrants(context.db, context.scope.organizationId, entityId);
        const people = await workspacePeople(
          context.db,
          context.scope,
          members.map((m) => m.actorEntityId),
        );
        return {
          workspaceLevel: entity.workspaceLevel,
          members,
          people: people.map(({ entityId, name, image }) => ({ entityId, name, image })),
        };
      }
      return { workspaceLevel: entity.workspaceLevel };
    },
    changeAudience(entityId: string, { expectedWorkspaceLevel, workspaceLevel }: AudienceChange) {
      return context.transaction(async (ctx) => {
        const access = await ctx.authorize(entityId, "share", { type: shareableTypes });
        const { entity } = access;
        if (entity.workspaceLevel !== expectedWorkspaceLevel)
          throw new ConflictError("General access changed. Review it and try again.");
        if (workspaceLevel === expectedWorkspaceLevel) return { workspaceLevel };
        if (entity.entityType === "interface" && workspaceLevel) {
          const { definition } = await interfaceRepository(ctx).get(entityId);
          await requireSources(ctx, definition, "workspace");
        }
        const { organizationId } = ctx.scope;
        await ctx.db
          .update(entities)
          .set({ workspaceLevel, updatedAt: new Date() })
          .where(and(eq(entities.organizationId, organizationId), eq(entities.entityId, entityId)));
        if (entity.entityType === "project" && !workspaceLevel)
          await requireAssignedReaders(ctx, entityId);
        await recordActivity(
          ctx,
          {
            entityId,
            action: workspaceLevel ? "shared" : "unshared",
            changedFields: ["sharing"],
            changes: {
              before: { workspaceLevel: expectedWorkspaceLevel },
              after: { workspaceLevel },
            },
          },
          access,
        );
        ctx.effects.hint({ audience: realtimeKeys.organization(organizationId), domain: "access" });
        return { workspaceLevel };
      });
    },
  };
}
