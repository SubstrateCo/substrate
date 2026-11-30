import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { attachmentTypes } from "@substrate/contracts/records";

import { displayTitleOf } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import { linkRepository } from "../../core/links/repository";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import { calendarRepository } from "../calendar/repository";
import { related } from "../context/records/related";
import { mcpCalendarTools } from "./calendar";
import { mcpCompanyTools } from "./companies";
import { mcpContactTools } from "./contacts";
import { mcpCrmTools } from "./crm";
import { recordFiles } from "./files";
import { iso } from "./formatting";
import { mcpInterfaceTools } from "./interfaces";
import { mcpTableTools } from "./tables";
import { mcpTaskQueries } from "./tasks";
import { and, eq } from "drizzle-orm";

export function mcpRecordTools(ctx: RepositoryContext, identity: SessionIdentity) {
  return {
    async get({ recordId }: McpInput<"get_record">) {
      // One authorized entity probe selects exactly one domain reader.
      const { entity } = await ctx.requireAccess(recordId, "view");
      const loaders = {
        task: () => mcpTaskQueries(ctx, identity).getTask(recordId),
        project: () => mcpTaskQueries(ctx, identity).getProject({ projectId: recordId }),
        contact: () => mcpContactTools(ctx, identity).get({ entityId: recordId }),
        company: () => mcpCompanyTools(ctx, identity).get({ entityId: recordId }),
        deal: () => mcpCrmTools(ctx, identity).get({ entityId: recordId }),
        contact_interaction: () => mcpContactTools(ctx, identity).getInteraction(recordId),
        table: () => mcpTableTools(ctx, identity).get({ tableId: recordId }),
        table_row: () =>
          mcpTableTools(ctx, identity).row({
            tableId: entity.accessEntityId,
            rowId: recordId,
          }),
        interface: () => mcpInterfaceTools(ctx).get({ interfaceId: recordId }),
        calendar_event: () => mcpCalendarTools(ctx).event({ eventId: recordId }),
        calendar: () =>
          calendarRepository(ctx)
            .list()
            .then((rows) => {
              const row = rows.find((item) => item.entityId === recordId);
              if (!row) throw new AccessDeniedError();
              return row;
            }),
      };
      if (entity.entityType === "actor") throw new AccessDeniedError();
      const detail = await loaders[entity.entityType]();
      const location = entity.accessEntityId === recordId ? null : entity.accessEntityId;
      const [container] = location
        ? await ctx.db
            .select({ archivedAt: entities.archivedAt })
            .from(entities)
            .where(
              and(
                eq(entities.organizationId, ctx.scope.organizationId),
                eq(entities.entityId, location),
              ),
            )
        : [];
      return {
        recordId,
        type: entity.entityType,
        title: displayTitleOf(entity),
        archived: !!(entity.archivedAt || container?.archivedAt),
        location,
        responsibleActorEntityId: entity.responsibleActorEntityId,
        createdByActorEntityId: entity.createdByActorEntityId,
        createdAt: iso(entity.createdAt),
        attachments: attachmentTypes.some((type) => type === entity.entityType)
          ? await recordFiles(ctx.db, ctx.scope.organizationId, recordId)
          : [],
        detail,
      };
    },
    async related({ recordId, ...options }: McpInput<"list_related">) {
      const result = await related(ctx, identity, recordId, options);
      return {
        ...result,
        messages: result.messages && {
          ...result.messages,
          items: result.messages.items.map((item) => ({
            ...item,
            createdAt: iso(item.createdAt),
            deletedAt: item.deletedAt ? iso(item.deletedAt) : null,
          })),
        },
      };
    },
    async link({ recordId, otherRecordId }: McpInput<"link_records">) {
      await linkRepository(ctx).create({ entityId: recordId, otherEntityId: otherRecordId });
      return { linked: true };
    },
    async unlink({ recordId, otherRecordId }: McpInput<"unlink_records">) {
      await linkRepository(ctx).remove({ entityId: recordId, otherEntityId: otherRecordId });
      return { linked: false };
    },
  };
}
