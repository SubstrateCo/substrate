import { recordDenial } from "@substrate/contracts/access/capabilities";
import { activityCursor } from "@substrate/contracts/activity";
import type { McpInput, RecordDetail } from "@substrate/contracts/agent-tools/tools";
import type { CalendarView } from "@substrate/contracts/calendar";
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
import { requireShareLevel } from "../../../core/permissions/repository";
import type { AuthorizedAccess, RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { listActivity } from "../../activity/activity";
import { calendarRepository } from "../../calendar/repository";
import { companiesRepository } from "../../contacts/companies";
import { contactApplicationRepository } from "../../contacts/repository";
import { related } from "../../context/records/related";
import { attachReference, detachReference } from "../../context/service";
import { libraryRepository } from "../../files/library/library";
import { fileFolders, libraryFiles } from "../../files/library/library.schema";
import { interfaceRepository } from "../../interfaces/repository";
import { labelRepository } from "../../labels/repository";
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
  phase: "proposal" | "execution" = "proposal",
) {
  const ids = [...new Set(recordIds)];
  const visible = await ctx.requireAccessAll(ids, "view");
  for (const { entity } of visible) {
    if (entity.entityType !== recordType)
      throw new ValidationError(`Every record ID must be a ${recordType}.`);
  }
  // Approval binds individual targets before dispatch. Claim batches in container order
  // and inherited containers before their children. A single root is itself bound.
  const orderedClaim =
    phase === "proposal" &&
    recordType !== "task" &&
    recordType !== "project" &&
    (ids.length > 1 || visible.some(({ entity }) => entity.accessEntityId !== entity.entityId));
  const accesses = orderedClaim
    ? await ctx.requireStructuralAccessAll(ids, "owner", { type: recordType })
    : await ctx.requireAccessAll(ids, recordType === "task" ? "edit" : "owner", {
        type: recordType,
      });
  if (
    (recordType === "file" || recordType === "file_folder") &&
    accesses.some(({ entity }, i) => entity.accessEntityId !== visible[i]!.entity.accessEntityId)
  )
    throw new ConflictError("This item moved. Reload it before deleting.");
  for (const { entity, level } of accesses) {
    const reason = recordDenial(recordType, "delete", { level, archived: !!entity.archivedAt });
    if (reason === "archiveFirst") throw new ValidationError(`Archive the ${recordType} first.`);
  }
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
  async function referenceTarget(context: RepositoryContext, recordId: string) {
    const { entity } = await context.requireAccess(recordId, "view");
    const type = contextEntityTypes.find((entry) => entry === entity.entityType);
    if (!type) throw new ValidationError(`A message cannot be linked to a ${entity.entityType}.`);
    return { type, id: recordId };
  }
  async function requireTasks(context: RepositoryContext, ...ids: string[]) {
    for (const id of ids)
      if ((await context.requireAccess(id, "view")).entity.entityType !== "task")
        throw new ValidationError(
          "blocks and duplicates link two tasks. Use related_to for other records.",
        );
  }
  type ReadBatch = {
    calendars?: Map<string, CalendarView>;
    labels?: Map<string, RecordDetail<"label">>;
  };
  async function getOne(
    recordId: string,
    {
      includeMetadata,
      projection,
    }: Pick<McpInput<"get_records">, "includeMetadata" | "projection">,
    access?: AuthorizedAccess<"view">,
    batch: ReadBatch = {},
  ) {
    // One authorized entity probe selects exactly one domain reader.
    const { entity, container } = access ?? (await ctx.requireAccess(recordId, "view"));
    if (entity.entityType === "actor") throw new AccessDeniedError();
    const common = {
      recordId,
      type: entity.entityType,
      title: displayTitleOf(entity),
      archived: !!(entity.archivedAt || container.archivedAt),
      location: entity.accessEntityId === recordId ? null : entity.accessEntityId,
      responsibleActorEntityId: entity.responsibleActorEntityId,
      createdByActorEntityId: entity.createdByActorEntityId,
      createdAt: iso(entity.createdAt),
      ...(includeMetadata && { metadata: await recordMetadata(ctx, entity) }),
    };
    if (projection === "header") return common;
    const loaders = {
      label: async () => {
        if (!batch.labels) {
          const rows = await labelRepository(ctx).list();
          batch.labels = new Map(rows.map((row) => [row.id, row]));
        }
        const row = batch.labels.get(recordId);
        if (!row) throw new AccessDeniedError();
        return row;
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
      calendar: async () => {
        if (!batch.calendars) {
          const rows = await calendarRepository(ctx).list();
          batch.calendars = new Map(rows.map((row) => [row.entityId, row]));
        }
        const row = batch.calendars.get(recordId);
        if (!row) throw new AccessDeniedError();
        return row;
      },
    };
    const detail = await loaders[entity.entityType]();
    let attachments: Awaited<ReturnType<typeof recordFiles>> = [];
    // A task's detail already carries its files.
    if (entity.entityType === "task" && "attachments" in detail) attachments = detail.attachments;
    else if (attachmentTypes.some((type) => type === entity.entityType))
      attachments = await recordFiles(ctx.db, ctx.scope.organizationId, recordId);
    return {
      ...common,
      attachments,
      detail,
    };
  }
  type Read = Awaited<ReturnType<typeof getOne>>;
  function get(
    input: McpInput<"get_records"> & { recordId: string; projection?: "full"; recordIds?: never },
  ): Promise<Extract<Read, { detail: unknown }>>;
  function get(
    input: McpInput<"get_records"> & { recordIds: string[] },
  ): Promise<{ records: Read[] }>;
  function get(input: McpInput<"get_records">): Promise<Read | { records: Read[] }>;
  async function get(input: McpInput<"get_records">) {
    if (input.recordIds) {
      const records = [];
      const accesses = await ctx.requireAccessAll(input.recordIds, "view");
      const batch: ReadBatch = {};
      for (const access of accesses)
        records.push(await getOne(access.entity.entityId, input, access, batch));
      return { records };
    }
    if (!input.recordId) throw new ValidationError("Supply recordId or recordIds, not both.");
    return getOne(input.recordId, input);
  }
  return {
    get,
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
    async updateLinks(input: McpInput<"update_record_links">) {
      return ctx.transaction(async (tx) => {
        for (const item of input.updates) {
          const end = linkEnd(item);
          if (end.kind === "message") {
            const target = await referenceTarget(tx, item.recordId);
            if (item.linked) await attachReference(tx, identity, end, target);
            else await detachReference(tx, identity, end, target);
          } else if (item.relation === "related_to") {
            const link = { entityId: item.recordId, otherEntityId: end.id };
            if (item.linked) await linkRepository(tx).create(link);
            else await linkRepository(tx).remove(link);
          } else {
            await requireTasks(tx, item.recordId, end.id);
            if (item.linked) {
              await taskRepository(tx).addLink(item.recordId, item.relation, end.id);
              continue;
            }
            const link = (await linksOfTask(tx, item.recordId)).find((entry) => {
              const side = entry.source?.entityId === item.recordId ? "source" : "target";
              const other = side === "source" ? entry.target : entry.source;
              return (
                other?.entityId === end.id && taskLinkRelation(entry.kind, side) === item.relation
              );
            });
            if (link) await taskRepository(tx).removeLink(item.recordId, link.id);
          }
        }
        return { records: input.updates.map((item) => ({ ...item })) };
      });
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
          if (type === "label") await labelRepository(tx).update(recordId, { archived });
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
        const accesses = await requireDeletableRecords(tx, recordType, recordIds, "execution");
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
    async share(input: McpInput<"share_records">) {
      if (input.updates)
        return ctx.transaction(async (tx) => {
          const planned = [];
          for (const item of input.updates!) {
            const type = await typeOf(tx, item.recordId, shareableTypes, "share_records");
            await tx.requireAccess(item.recordId, "owner", { type });
            if (item.level !== null) requireShareLevel(type, item.level);
            if ((await tx.requireActiveActor(item.actorId)).type !== "human")
              throw new AccessDeniedError();
            const review =
              type === "interface" && item.level !== null
                ? await interfaceRepository(tx).previewShare(item.recordId, item.actorId)
                : undefined;
            planned.push({ item, type, review });
          }
          if (planned.some(({ review }) => review && !review.ready))
            return {
              records: planned.map(({ item, review }) => ({
                ...item,
                shared: false,
                ...(review && { review }),
              })),
            };
          const results = [];
          for (const { item, type, review } of planned) {
            await changeRecordAccess(tx, {
              type,
              entityId: item.recordId,
              actorEntityId: item.actorId,
              level: item.level,
            });
            results.push({
              ...item,
              ...(type === "interface" && { shared: true }),
              ...(review && { review }),
            });
          }
          return { records: results };
        });
      const { requestId } = input;
      const recordId = input.recordId!;
      const actorId = input.actorId!;
      const level = input.level ?? null;
      const type = await typeOf(ctx, recordId, shareableTypes, "share_records");
      if (level !== null) requireShareLevel(type, level);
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
