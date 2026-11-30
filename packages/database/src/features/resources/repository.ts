import {
  manageResource,
  managedResourceTypes,
  type ManagedResource,
} from "@substrate/contracts/organizations/resources";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { archiveDeal } from "../crm/lifecycle";
import { deleteArchivedProject, setProjectArchived } from "../projects/lifecycle";
import { releaseDeletedRecords } from "./deleted-records";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

export function resourceRepository(context: RepositoryContext) {
  return {
    async list(): Promise<ManagedResource[]> {
      await context.requireOrganizationAdmin({ human: true });
      const rows = await context.db
        .select({
          entityId: entities.entityId,
          // SAFETY: the filter below keeps only managed resource types.
          type: sql<ManagedResource["type"]>`${entities.entityType}`,
          name: entities.title,
          archived: sql<boolean>`${entities.archivedAt} IS NOT NULL`,
        })
        .from(entities)
        .where(
          and(
            eq(entities.organizationId, context.scope.organizationId),
            isNull(entities.deletedAt),
            eq(entities.accessEntityId, entities.entityId),
            inArray(entities.entityType, managedResourceTypes),
          ),
        )
        .orderBy(asc(entities.entityType), asc(entities.title), asc(entities.entityId));
      return rows;
    },
    async manage(raw: z.input<typeof manageResource>) {
      const input = manageResource.parse(raw);
      if (input.organizationId !== context.scope.organizationId)
        throw new ValidationError("Choose the current organization.");
      return context.transaction(async (ctx) => {
        const entity = await ctx.requireResourceManagement(input.entityId, input.type);
        switch (input.type) {
          case "project":
            if (input.action === "delete") await deleteArchivedProject(ctx, input.entityId);
            else await setProjectArchived(ctx, input.entityId, input.action === "archive");
            break;
          case "deal":
            if (input.action === "delete")
              throw new ValidationError("Archive deals instead of deleting them.");
            await archiveDeal(ctx, entity, input.action === "archive");
            break;
          case "table":
          case "interface": {
            if (input.action !== "delete")
              throw new ValidationError("This resource does not support archiving.");
            const deleted = await ctx.db
              .update(entities)
              .set({ deletedAt: new Date(), updatedAt: new Date() })
              .where(
                and(
                  eq(entities.organizationId, ctx.scope.organizationId),
                  eq(entities.accessEntityId, input.entityId),
                  isNull(entities.deletedAt),
                ),
              )
              .returning({ entityId: entities.entityId });
            await releaseDeletedRecords(
              ctx,
              deleted.map((row) => row.entityId),
            );
            break;
          }
        }
        ctx.effects.hint({
          audience: realtimeKeys.organization(ctx.scope.organizationId),
          domain: "access",
        });
      });
    },
  };
}
