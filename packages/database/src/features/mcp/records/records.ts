import { activityCursor } from "@substrate/contracts/activity";
import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { contextEntityTypes } from "@substrate/contracts/context/input";
import {
  archivableTypes,
  attachmentTypes,
  shareableTypes,
  type EntityType,
} from "@substrate/contracts/records";
import { taskLinkRelation } from "@substrate/contracts/tasks/links";

import { displayTitleOf } from "../../../core/entities/header";
import { linkRepository } from "../../../core/links/repository";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { listActivity } from "../../activity/activity";
import { calendarRepository } from "../../calendar/repository";
import { companiesRepository } from "../../contacts/companies";
import { contactApplicationRepository } from "../../contacts/repository";
import { related } from "../../context/records/related";
import { attachReference, detachReference } from "../../context/service";
import { libraryRepository } from "../../files/library/library";
import { fileFolders, libraryFiles } from "../../files/library/library.schema";
import { interfaceRepository } from "../../interfaces/repository";
import { loadConversation } from "../../messaging/access";
import { archiveChannel } from "../../messaging/channels";
import { requireChannelRename } from "../../messaging/conversations/channel-names";
import { projectRepository } from "../../projects/repository";
import { changeRecordAccess } from "../../resources/sharing";
import { archiveTable } from "../../tables/lifecycle";
import { tablesRepository } from "../../tables/repository";
import { linksOfTask } from "../../tasks/links";
import { taskRepository } from "../../tasks/repository";
import { workspaceTasks } from "../../tasks/tasks.schema";
import { mcpCompanyTools } from "../contacts/companies";
import { mcpContactTools } from "../contacts/contacts";
import { recordFiles } from "../files";
import { iso, messageRef } from "../formatting";
import { mcpInterfaceTools } from "../interfaces";
import { jsonCursor } from "../pagination";
import { mcpTaskQueries } from "../projects/tasks";
import { mcpTableTools } from "../tables/tables";
import { recordMetadata } from "./metadata";
import { sql } from "drizzle-orm";

/** The other end of a link: exactly one of a record and a message. */
function linkEnd(input: { otherRecordId?: string; messageId?: string; relation: string }) {
  const { otherRecordId, messageId, relation } = input;
  if (otherRecordId && !messageId) return { kind: "record" as const, id: otherRecordId };
  if (messageId && !otherRecordId) {
    if (relation !== "related_to")
      throw new ValidationError("A message link has relation related_to.");
    return { kind: "message" as const, messageId };
  }
  throw new ValidationError("Set otherRecordId or messageId, not both.");
}

/** Checks that every record in a `delete_records` batch matches `recordType` and can be deleted. */
export async function requireDeletableRecords(
  ctx: RepositoryContext,
  recordType: McpInput<"delete_records">["recordType"],
  recordIds: readonly string[],
) {
  const ids = [...new Set(recordIds)];
  const visible = await ctx.requireAccessAll(ids, "view");
  for (const { entity } of visible) {
    if (entity.entityType !== recordType)
      throw new ValidationError(`Every record ID must be a ${recordType}.`);
  }
  const accesses =
    recordType === "task" || recordType === "project"
      ? await ctx.requireAccessAll(ids, recordType === "task" ? "edit" : "owner", {
          type: recordType,
        })
      : await ctx.requireStructuralAccessAll(ids, "owner", { type: recordType });
  if (recordType === "project" && accesses.some(({ entity }) => !entity.archivedAt))
    throw new ValidationError("Archive the project first.");
  if (recordType === "file_folder" && ids.length) {
    const [contents] = await ctx.db.execute<{ nonempty: boolean }>(sql`
      SELECT (
        EXISTS (SELECT 1 FROM ${fileFolders}
          WHERE organization_id = ${ctx.scope.organizationId}
            AND parent_folder_entity_id IN ${ids})
        OR EXISTS (SELECT 1 FROM ${libraryFiles}
          WHERE organization_id = ${ctx.scope.organizationId}
            AND parent_folder_entity_id IN ${ids})
      ) AS nonempty
    `);
    if (contents!.nonempty)
      throw new ValidationError("Move or delete this folder's contents first.");
  }
  return accesses;
}

export function mcpRecordTools(ctx: RepositoryContext, identity: SessionIdentity) {
  /** The record's type, when the tool supports it. Otherwise names what the tool covers. */
  async function typeOf<T extends EntityType>(
    context: RepositoryContext,
    recordId: string,
    types: readonly T[],
    tool: string,
  ) {
    const { entity } = await context.requireAccess(recordId, "view");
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
      const { entity, container } = await ctx.requireAccess(recordId, "view");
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
        table: () => mcpTableTools(ctx, identity).get({ tableId: recordId }),
        table_row: () =>
          mcpTableTools(ctx, identity).row({
            tableId: entity.accessEntityId,
            rowId: recordId,
          }),
        file: () => libraryRepository(ctx).get(recordId),
        file_folder: () => libraryRepository(ctx).get(recordId),
        interface: () => mcpInterfaceTools(ctx).get(recordId),
        calendar_event: () => calendarRepository(ctx).event(recordId),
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
      let attachments: Awaited<ReturnType<typeof recordFiles>> = [];
      // A task's detail already carries its files.
      if (entity.entityType === "task" && "attachments" in detail) attachments = detail.attachments;
      else if (attachmentTypes.some((type) => type === entity.entityType))
        attachments = await recordFiles(ctx.db, ctx.scope.organizationId, recordId);
      return {
        recordId,
        type: entity.entityType,
        title: displayTitleOf(entity),
        archived: !!(entity.archivedAt || container.archivedAt),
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
    async archive({ recordIds, archived }: McpInput<"archive_records">) {
      return ctx.transaction(async (tx) => {
        for (const recordId of recordIds) {
          const type = await typeOf(tx, recordId, archivableTypes, "archive_records");
          if (type === "project") {
            const projects = projectRepository(tx);
            await (archived ? projects.archive(recordId) : projects.restore(recordId));
          }
          if (type === "task") await taskRepository(tx).setArchived(recordId, archived);
          if (type === "table") await archiveTable(tx, recordId, archived);
          if (type === "interface") await interfaceRepository(tx).archive(recordId, archived);
          if (type === "contact")
            await contactApplicationRepository(tx).archive(recordId, archived);
          if (type === "company") await companiesRepository(tx).archiveCompany(recordId, archived);
          if (type === "channel") {
            await requireChannelRename(tx, identity, recordId);
            await tx.requireStructuralAccess(recordId, "owner");
            await archiveChannel(tx, recordId, archived);
          }
        }
        return { recordIds, archived };
      });
    },
    async delete({ recordType, recordIds }: McpInput<"delete_records">) {
      return ctx.transaction(async (tx) => {
        const accesses = await requireDeletableRecords(tx, recordType, recordIds);
        const tasks = taskRepository(tx);
        let roots = recordIds;
        if (recordType === "task" && recordIds.length) {
          const table = workspaceTasks(tx.scope.organizationId);
          const ancestors = await tx.db.execute<{ rootId: string }>(sql`
            WITH RECURSIVE ancestors AS (
              SELECT entity_id AS root_id, entity_id, parent_task_entity_id, project_entity_id
              FROM ${table}
              WHERE organization_id = ${tx.scope.organizationId} AND entity_id IN ${recordIds}
              UNION
              SELECT a.root_id, parent.entity_id, parent.parent_task_entity_id, parent.project_entity_id
              FROM ${table} parent JOIN ancestors a ON parent.entity_id = a.parent_task_entity_id
                AND parent.project_entity_id = a.project_entity_id
              WHERE parent.organization_id = ${tx.scope.organizationId}
            )
            SELECT DISTINCT root_id AS "rootId" FROM ancestors a
            WHERE NOT EXISTS (
              SELECT 1 FROM ancestors ancestor WHERE ancestor.root_id = a.root_id
                AND ancestor.entity_id <> ancestor.root_id AND ancestor.entity_id IN ${recordIds}
            )
          `);
          const rootIds = new Set(ancestors.map((row) => row.rootId));
          roots = recordIds.filter((id) => rootIds.has(id));
        }
        const byId = new Map(accesses.map((access) => [access.entity.entityId, access.entity]));
        for (const recordId of roots) {
          if (recordType === "task") {
            await tasks.delete(recordId, byId.get(recordId)!.accessEntityId);
          }
          if (recordType === "project") await projectRepository(tx).delete(recordId);
          if (recordType === "table") await tablesRepository(tx).delete(recordId);
          if (recordType === "interface") await interfaceRepository(tx).delete(recordId);
          if (recordType === "file" || recordType === "file_folder")
            await libraryRepository(tx).delete(recordId);
        }
        return { deleted: true as const, recordType, recordIds };
      });
    },
    async share({ requestId, recordId, actorId, level }: McpInput<"share_record">) {
      const type = await typeOf(ctx, recordId, shareableTypes, "share_record");
      if (type === "interface") {
        const interfaces = interfaceRepository(ctx);
        const review =
          level === null ? undefined : await interfaces.previewShare(recordId, actorId);
        if (review && !review.ready) return { recordId, actorId, level, shared: false, review };
        await interfaces.share({ requestId, interfaceId: recordId, actorEntityId: actorId, level });
        return { recordId, actorId, level, shared: true, ...(review && { review }) };
      }
      if (type === "table")
        await tablesRepository(ctx).share({
          requestId,
          tableId: recordId,
          actorEntityId: actorId,
          level,
        });
      else
        await changeRecordAccess(ctx, { type, entityId: recordId, actorEntityId: actorId, level });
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
