import { activityCursor } from "@substrate/contracts/activity";
import {
  archivableTypes,
  shareableTypes,
  type McpInput,
} from "@substrate/contracts/agent-tools/tools";
import { contextEntityTypes } from "@substrate/contracts/context/input";
import { attachmentTypes, type EntityType } from "@substrate/contracts/records";
import { taskLinkRelation } from "@substrate/contracts/tasks/links";

import { displayTitleOf } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import { linkRepository } from "../../../core/links/repository";
import { permissionRepository } from "../../../core/permissions/repository";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { listActivity } from "../../activity/activity";
import { calendarRepository } from "../../calendar/repository";
import { companiesRepository } from "../../contacts/companies";
import { contactApplicationRepository } from "../../contacts/repository";
import { contextContactInteractionRepository } from "../../context/interactions/contact-interactions";
import { related } from "../../context/records/related";
import { attachReference, detachReference } from "../../context/service";
import { crmRepository } from "../../crm/repository";
import { libraryRepository } from "../../files/library/library";
import { interfacesRepository } from "../../interfaces/repository";
import { loadConversation } from "../../messaging/access";
import { archiveChannel } from "../../messaging/channels";
import { requireChannelRename } from "../../messaging/conversations/channel-names";
import { projectRepository } from "../../projects/repository";
import { tablesRepository } from "../../tables/repository";
import { linksOfTask } from "../../tasks/links";
import { taskRepository } from "../../tasks/repository";
import { mcpCalendarTools } from "../calendar";
import { mcpCompanyTools } from "../contacts/companies";
import { mcpContactTools } from "../contacts/contacts";
import { recordFiles } from "../files";
import { iso, messageRef } from "../formatting";
import { jsonCursor } from "../pagination";
import { mcpTaskQueries } from "../projects/tasks";
import { mcpInterfaceTools } from "../tables/interfaces";
import { mcpTableTools } from "../tables/tables";
import { linkSummary } from "./links";
import { recordMetadata } from "./metadata";
import { and, eq } from "drizzle-orm";

/** The other end of a link: exactly one of a record and a message. */
function linkEnd(input: { otherRecordId?: string; messageId?: string; relation: string }) {
  if (!input.otherRecordId === !input.messageId)
    throw new ValidationError("Set otherRecordId or messageId, not both.");
  if (input.messageId && input.relation !== "related_to")
    throw new ValidationError("A message link has relation related_to.");
  return input.messageId
    ? { kind: "message" as const, messageId: input.messageId }
    : { kind: "record" as const, id: input.otherRecordId! };
}

export function mcpRecordTools(ctx: RepositoryContext, identity: SessionIdentity) {
  /** The record's type, when the tool supports it. Otherwise names what the tool covers. */
  async function typeOf<T extends EntityType>(recordId: string, types: readonly T[], tool: string) {
    const { entity } = await ctx.requireAccess(recordId, "view");
    const type = types.find((entry) => entry === entity.entityType);
    if (!type)
      throw new ValidationError(
        `${tool} does not work for a ${entity.entityType}. It works for ${types.join(", ")}.`,
      );
    return type;
  }
  async function referenceTarget(recordId: string) {
    const { entity } = await ctx.requireAccess(recordId, "view");
    const type = contextEntityTypes.find((entry) => entry === entity.entityType);
    if (!type) throw new ValidationError(`A message cannot be linked to a ${entity.entityType}.`);
    return { type, id: recordId };
  }
  async function requireTasks(...ids: string[]) {
    for (const id of ids)
      if ((await ctx.requireAccess(id, "view")).entity.entityType !== "task")
        throw new ValidationError(
          "blocks and duplicates link two tasks. Use related_to for other records.",
        );
  }
  return {
    async get({ recordId, includeMetadata }: McpInput<"get_record">) {
      // One authorized entity probe selects exactly one domain reader.
      const { entity } = await ctx.requireAccess(recordId, "view");
      const loaders = {
        channel: async () => {
          const channel = await loadConversation(ctx.db, identity, recordId);
          return {
            conversationId: channel.id,
            private: channel.private,
            ownerUserId: channel.createdBy,
          };
        },
        task: () => mcpTaskQueries(ctx, identity).getTask(recordId),
        project: () => mcpTaskQueries(ctx, identity).getProject({ projectId: recordId }),
        contact: () => mcpContactTools(ctx, identity).get({ entityId: recordId }),
        company: () => mcpCompanyTools(ctx, identity).get({ entityId: recordId }),
        deal: async () => {
          const crm = crmRepository(ctx);
          const found = await crm.getDeal(recordId);
          const stageName =
            (await crm.pipeline()).find((stage) => stage.id === found.deal.stageId)?.name ?? null;
          const record = { ...found, deal: { ...found.deal, stageName } };
          return { record, linked: await linkSummary(ctx, identity, recordId) };
        },
        contact_interaction: () => mcpContactTools(ctx, identity).getInteraction(recordId),
        table: () => mcpTableTools(ctx, identity).get({ tableId: recordId }),
        table_row: () =>
          mcpTableTools(ctx, identity).row({
            tableId: entity.accessEntityId,
            rowId: recordId,
          }),
        interface: () => mcpInterfaceTools(ctx).get({ interfaceId: recordId }),
        file: () => libraryRepository(ctx).get(recordId),
        file_folder: () => libraryRepository(ctx).get(recordId),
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
      let attachments: Awaited<ReturnType<typeof recordFiles>> = [];
      // A task's detail already carries its files.
      if (entity.entityType === "task" && "attachments" in detail) attachments = detail.attachments;
      else if (attachmentTypes.some((type) => type === entity.entityType))
        attachments = await recordFiles(ctx.db, ctx.scope.organizationId, recordId);
      return {
        recordId,
        type: entity.entityType,
        title: displayTitleOf(entity),
        archived: !!(entity.archivedAt || container?.archivedAt),
        location,
        responsibleActorEntityId: entity.responsibleActorEntityId,
        createdByActorEntityId: entity.createdByActorEntityId,
        createdAt: iso(entity.createdAt),
        attachments,
        detail,
        ...(includeMetadata && { metadata: await recordMetadata(ctx, entity) }),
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
    async link(input: McpInput<"link_records">) {
      const end = linkEnd(input);
      if (end.kind === "message") {
        await attachReference(ctx, identity, end, await referenceTarget(input.recordId));
      } else if (input.relation === "related_to") {
        await linkRepository(ctx).create({ entityId: input.recordId, otherEntityId: end.id });
      } else {
        await requireTasks(input.recordId, end.id);
        await taskRepository(ctx).addLink(input.recordId, input.relation, end.id);
      }
      return { linked: true };
    },
    async unlink(input: McpInput<"unlink_records">) {
      const end = linkEnd(input);
      if (end.kind === "message") {
        await detachReference(ctx, identity, end, await referenceTarget(input.recordId));
      } else if (input.relation === "related_to") {
        await linkRepository(ctx).remove({ entityId: input.recordId, otherEntityId: end.id });
      } else {
        await requireTasks(input.recordId, end.id);
        const link = (await linksOfTask(ctx, input.recordId)).find((entry) => {
          const side = entry.source?.entityId === input.recordId ? "source" : "target";
          const other = side === "source" ? entry.target : entry.source;
          return (
            other?.entityId === end.id && taskLinkRelation(entry.kind, side) === input.relation
          );
        });
        if (link) await taskRepository(ctx).removeLink(input.recordId, link.id);
      }
      return { linked: false };
    },
    async archive({ recordId, archived }: McpInput<"archive_record">) {
      const type = await typeOf(recordId, archivableTypes, "archive_record");
      const projects = projectRepository(ctx);
      if (type === "project")
        await (archived ? projects.archive(recordId) : projects.restore(recordId));
      if (type === "task") await taskRepository(ctx).setArchived(recordId, archived);
      if (type === "deal") await crmRepository(ctx).archive(recordId, archived);
      if (type === "contact") await contactApplicationRepository(ctx).archive(recordId, archived);
      if (type === "company") await companiesRepository(ctx).archiveCompany(recordId, archived);
      if (type === "channel")
        await ctx.transaction(async (tx) => {
          await requireChannelRename(tx, identity, recordId);
          await tx.requireStructuralAccess(recordId, "owner");
          await archiveChannel(tx, recordId, archived);
        });
      return { recordId, type, archived };
    },
    async delete({ recordType, recordIds }: McpInput<"delete_records">) {
      return ctx.transaction(async (tx) => {
        for (const recordId of recordIds) {
          const { entity } = await tx.requireAccess(recordId, "view");
          if (entity.entityType !== recordType)
            throw new ValidationError(`Every record ID must be a ${recordType}.`);
        }
        const tasks = taskRepository(tx);
        const selected = new Set(recordIds);
        const roots: string[] = [];
        for (const recordId of recordIds) {
          let parent =
            recordType === "task" ? (await tasks.get(recordId)).parentTaskEntityId : null;
          while (parent && !selected.has(parent))
            parent = (await tasks.get(parent)).parentTaskEntityId;
          if (!parent) roots.push(recordId);
        }
        for (const recordId of roots) {
          if (recordType === "task") {
            const task = await tasks.get(recordId);
            await tasks.delete(recordId, task.projectEntityId);
          }
          if (recordType === "project") await projectRepository(tx).delete(recordId);
          if (recordType === "file" || recordType === "file_folder")
            await libraryRepository(tx).delete(recordId);
          if (recordType === "contact_interaction")
            await contextContactInteractionRepository(tx).deleteInteraction(recordId);
          if (recordType === "table") await tablesRepository(tx).delete(recordId);
          if (recordType === "interface") await interfacesRepository(tx).delete(recordId);
        }
        return { deleted: true as const, recordType, recordIds };
      });
    },
    async share({ requestId, recordId, actorId, level }: McpInput<"share_record">) {
      const type = await typeOf(recordId, shareableTypes, "share_record");
      const change = { requestId, actorEntityId: actorId, level };
      if (type === "project" && level) await projectRepository(ctx).share(recordId, actorId, level);
      if (type === "project" && !level) await projectRepository(ctx).revoke(recordId, actorId);
      if (type === "deal" && level) await crmRepository(ctx).share(recordId, actorId, level);
      if (type === "deal" && !level) await crmRepository(ctx).revoke(recordId, actorId);
      if (type === "table") await tablesRepository(ctx).share({ ...change, tableId: recordId });
      if (type === "interface")
        await interfacesRepository(ctx).share({ ...change, interfaceId: recordId });
      if (type === "file" || type === "file_folder") {
        const permissions = permissionRepository(ctx);
        if (level) await permissions.grant({ entityId: recordId, actorEntityId: actorId, level });
        else await permissions.revoke({ entityId: recordId, actorEntityId: actorId });
      }
      return { recordId, actorId, level };
    },
    async activity({ recordId, cursor, limit, since, until }: McpInput<"list_activity">) {
      const position = jsonCursor(
        ctx.scope,
        "list_activity",
        { recordId, cursor, limit, since, until },
        activityCursor,
      );
      const page = await listActivity(ctx, recordId, {
        since: since ? new Date(since) : undefined,
        until: until ? new Date(until) : undefined,
        before: position.value,
        limit,
        userId: identity.userId,
        changes: true,
      });
      return {
        items: page.items.map((event) => ({
          id: event.id,
          entityId: event.entityId,
          action: event.action,
          label: event.label,
          changedFields: event.changedFields,
          createdAt: event.createdAt,
          actor: { type: event.actor.type, displayName: event.actor.displayName },
          // Undefined fields are left out of the JSON result.
          relatedEntityId: event.relatedEntityId ?? undefined,
          source: event.source
            ? messageRef({
                id: event.source.messageId,
                conversationId: event.source.conversationId,
                threadId: event.source.threadId,
              })
            : undefined,
          changes: event.changes
            ? { before: event.changes.before ?? null, after: event.changes.after ?? null }
            : undefined,
        })),
        nextCursor: position.next(page.nextCursor),
      };
    },
  };
}
