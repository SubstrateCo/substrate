import {
  manageResource,
  managedResourceTypes,
  type ManagedResource,
  type ManagedResourceType,
} from "@substrate/contracts/organizations/resources";
import { realtimeKeys, type RealtimeAudience } from "@substrate/contracts/realtime";
import type { archivableTypes } from "@substrate/contracts/records";

import { entities } from "../../core/entities/schema";
import { humanAdminActors } from "../../core/organizations/roles";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { archiveChannel, deleteChannel } from "../messaging/channels";
import { deleteArchivedProject, setProjectArchived } from "../projects/lifecycle";
import { readerHints } from "../realtime/routing";
import { deleteTableDefinition } from "../tables/deletion";
import { deleteContainerRecords } from "./deleted-records";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

type ArchivableType = (typeof archivableTypes)[number];
const archive = {
  channel: archiveChannel,
  project: setProjectArchived,
  table: null,
  interface: null,
} satisfies { [K in ManagedResourceType]: K extends ArchivableType ? typeof archiveChannel : null };

const remove = {
  channel: deleteChannel,
  project: deleteArchivedProject,
  interface: deleteContainerRecords,
  async table(ctx, id) {
    await deleteContainerRecords(ctx, id);
    await deleteTableDefinition(ctx.db, ctx.scope.organizationId, id);
  },
} satisfies Record<ManagedResourceType, typeof deleteChannel>;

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
        await ctx.requireResourceManagement(input.entityId, input.type);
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
        if (input.action === "delete") return remove[input.type](ctx, input.entityId);
        const handler = archive[input.type];
        if (!handler) throw new ValidationError("This resource does not support archiving.");
        await handler(ctx, input.entityId, input.action === "archive");
      });
    },
  };
}
