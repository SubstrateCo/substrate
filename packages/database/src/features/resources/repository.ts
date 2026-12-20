import {
  manageResource,
  managedResourceTypes,
  type ManagedResource,
} from "@substrate/contracts/organizations/resources";
import { realtimeKeys, type RealtimeAudience } from "@substrate/contracts/realtime";

import { entities } from "../../core/entities/schema";
import { humanAdminActors } from "../../core/organizations/roles";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { archiveDeal } from "../crm/deals/lifecycle";
import { archiveChannel, deleteChannel } from "../messaging/channels";
import { deleteArchivedProject, setProjectArchived } from "../projects/lifecycle";
import { readerHints } from "../realtime/routing";
import { deleteTableDefinition } from "../tables/deletion";
import { deleteContainerRecords } from "./deleted-records";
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
        // Its readers lose or regain it and the admins list it. Read before a delete ends it.
        const organizationId = ctx.scope.organizationId;
        const access = (audience: Readonly<RealtimeAudience>) => ({
          audience,
          domain: "access" as const,
        });
        ctx.effects.replay([
          ...(await readerHints(ctx.db, organizationId, input.entityId, access)),
          ...(await humanAdminActors(ctx.db, [organizationId])).map((admin) =>
            access(realtimeKeys.actor(organizationId, admin.actorId)),
          ),
        ]);
        switch (input.type) {
          case "channel":
            if (input.action === "delete") await deleteChannel(ctx, input.entityId);
            else await archiveChannel(ctx, input.entityId, input.action === "archive");
            break;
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
            await deleteContainerRecords(ctx, input.entityId);
            if (input.type === "table")
              await deleteTableDefinition(ctx.db, organizationId, input.entityId);
            break;
          }
        }
      });
    },
  };
}
