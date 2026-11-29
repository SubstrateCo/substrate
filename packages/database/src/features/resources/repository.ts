import { manageResource, type ManagedResource } from "@substrate/contracts/organizations/resources";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { archiveCrmRecord } from "../crm/lifecycle";
import { crmAccounts, crmDeals } from "../crm/schema";
import { interfaces } from "../interfaces/schema";
import { deleteArchivedProject, setProjectArchived } from "../projects/lifecycle";
import { projects } from "../projects/schema";
import { dataTables } from "../tables/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

export function resourceRepository(context: RepositoryContext) {
  return {
    async list(): Promise<ManagedResource[]> {
      await context.requireOrganizationAdmin({ human: true });
      const rows = await context.db.execute<{
        entityId: string;
        type: ManagedResource["type"];
        name: string;
        archived: boolean;
      }>(sql`
        SELECT e.entity_id AS "entityId", e.entity_type AS type, r.name, r.archived
        FROM (
          SELECT entity_id, organization_id, name, archived_at IS NOT NULL AS archived FROM ${projects}
          UNION ALL SELECT entity_id, organization_id, name, archived_at IS NOT NULL FROM ${crmAccounts}
          UNION ALL SELECT entity_id, organization_id, title AS name, archived_at IS NOT NULL FROM ${crmDeals}
          UNION ALL SELECT entity_id, organization_id, name, false FROM ${dataTables}
          UNION ALL SELECT entity_id, organization_id, name, false FROM ${interfaces}
        ) r
        JOIN ${entities} e ON e.organization_id = r.organization_id AND e.entity_id = r.entity_id
        WHERE e.organization_id = ${context.scope.organizationId} AND e.deleted_at IS NULL
          AND e.access_entity_id = e.entity_id
        ORDER BY e.entity_type, r.name, e.entity_id`);
      return [...rows];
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
          case "account":
          case "deal":
            if (input.action === "delete")
              throw new ValidationError("Archive CRM records instead of deleting them.");
            await archiveCrmRecord(ctx, entity, input.action === "archive");
            break;
          case "table":
          case "interface":
            if (input.action !== "delete")
              throw new ValidationError("This resource does not support archiving.");
            await ctx.db
              .update(entities)
              .set({ deletedAt: new Date(), updatedAt: new Date() })
              .where(
                and(
                  eq(entities.organizationId, ctx.scope.organizationId),
                  eq(entities.accessEntityId, input.entityId),
                  isNull(entities.deletedAt),
                ),
              );
            break;
        }
        ctx.effects.hint({
          audience: realtimeKeys.organization(ctx.scope.organizationId),
          domain: "access",
        });
      });
    },
  };
}
