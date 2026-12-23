import { activityCursor } from "@substrate/contracts/activity";
import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { contextEntityTypes } from "@substrate/contracts/context/input";
import {
  archivableTypes,
  attachmentTypes,
  deletableTypes,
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
import { contextContactInteractionRepository } from "../../context/interactions/contact-interactions";
import { related } from "../../context/records/related";
import { attachReference, detachReference } from "../../context/service";
import { libraryRepository } from "../../files/library/library";
import { interfacesRepository } from "../../interfaces/repository";
import { loadConversation } from "../../messaging/access";
import { archiveChannel } from "../../messaging/channels";
import { requireChannelRename } from "../../messaging/conversations/channel-names";
import { projectRepository } from "../../projects/repository";
import { sharingPermissionsRepository } from "../../sharing/repository";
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
import { recordMetadata } from "./metadata";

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
        actor: async (): Promise<never> => {
          throw new AccessDeniedError();
        },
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
        calendar: async () => {
          const rows = await calendarRepository(ctx).list();
          const row = rows.find((item) => item.entityId === recordId);
          if (!row) throw new AccessDeniedError();
          return row;
        },
      } satisfies Record<EntityType, () => Promise<object>>;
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
        const projects = projectRepository(tx);
        const operations = {
          project: (recordId: string) =>
            archived ? projects.archive(recordId) : projects.restore(recordId),
          task: (recordId: string) => taskRepository(tx).setArchived(recordId, archived),
          contact: (recordId: string) =>
            contactApplicationRepository(tx).archive(recordId, archived),
          company: (recordId: string) => companiesRepository(tx).archiveCompany(recordId, archived),
          channel: async (recordId: string) => {
            await requireChannelRename(tx, identity, recordId);
            await tx.requireStructuralAccess(recordId, "owner");
            await archiveChannel(tx, recordId, archived);
          },
        } satisfies Record<
          (typeof archivableTypes)[number],
          (id: string) => Promise<void | object>
        >;
        for (const recordId of recordIds) {
          const type = await typeOf(tx, recordId, archivableTypes, "archive_records");
          await operations[type](recordId);
        }
        return { recordIds, archived };
      });
    },
    async delete({ recordType, recordIds }: McpInput<"delete_records">) {
      return ctx.transaction(async (tx) => {
        for (const recordId of recordIds) {
          const { entity } = await tx.requireAccess(recordId, "view");
          if (entity.entityType !== recordType)
            throw new ValidationError(`Every record ID must be a ${recordType}.`);
        }
        const tasks = taskRepository(tx);
        const operations = {
          task: async (recordId: string) => {
            const task = await tasks.get(recordId);
            await tasks.delete(recordId, task.projectEntityId);
          },
          project: (recordId: string) => projectRepository(tx).delete(recordId),
          file: (recordId: string) => libraryRepository(tx).delete(recordId),
          file_folder: (recordId: string) => libraryRepository(tx).delete(recordId),
          contact_interaction: (recordId: string) =>
            contextContactInteractionRepository(tx).deleteInteraction(recordId),
          table: (recordId: string) => tablesRepository(tx).delete(recordId),
          interface: (recordId: string) => interfacesRepository(tx).delete(recordId),
        } satisfies Record<(typeof deletableTypes)[number], (id: string) => Promise<void | object>>;
        const selected = new Set(recordIds);
        const roots: string[] = [];
        for (const recordId of recordIds) {
          let parent =
            recordType === "task" ? (await tasks.get(recordId)).parentTaskEntityId : null;
          while (parent && !selected.has(parent))
            parent = (await tasks.get(parent)).parentTaskEntityId;
          if (!parent) roots.push(recordId);
        }
        for (const recordId of roots) await operations[recordType](recordId);
        return { deleted: true as const, recordType, recordIds };
      });
    },
    async share({ requestId, recordId, actorId, level }: McpInput<"share_record">) {
      const type = await typeOf(ctx, recordId, shareableTypes, "share_record");
      const change = { requestId, actorEntityId: actorId, level };
      const shareFile = () =>
        sharingPermissionsRepository(ctx).shareFile({
          entityId: recordId,
          actorEntityId: actorId,
          level,
        });
      const shares = {
        project: () =>
          level
            ? projectRepository(ctx).share(recordId, actorId, level)
            : projectRepository(ctx).revoke(recordId, actorId),
        table: () => tablesRepository(ctx).share({ ...change, tableId: recordId }),
        interface: () => interfacesRepository(ctx).share({ ...change, interfaceId: recordId }),
        file: shareFile,
        file_folder: shareFile,
      } satisfies Record<(typeof shareableTypes)[number], () => Promise<void | object>>;
      await shares[type]();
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
