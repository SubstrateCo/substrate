import {
  activityInput,
  activityLabel,
  activityPageOptions,
  type Activity,
  type ActivityInput,
  type ActivityPage,
  type ActivityPageOptions,
} from "@substrate/contracts/activity";
import { appIds } from "@substrate/contracts/apps";
import { managedPicture } from "@substrate/contracts/files/pictures";
import { newId } from "@substrate/contracts/ids";
import { attentionHint, recordHint, type RecordAspect } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";
import { recordTypes, type RecordType } from "@substrate/contracts/records";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import {
  objectChange,
  objectChanges,
  type ObjectChange,
  type VariantChange,
} from "../../core/objects/events";
import { member } from "../../core/organizations/schema";
import { entityCursor, type RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { admitResponsibleChanges, responsibleColumns } from "../agent-work/admission/record-events";
import { hasTaskWork, taskWorkChanged } from "../agent-work/admission/task-scope";
import {
  matchActivities,
  subscriptionColumns,
} from "../agent-work/subscriptions/events/activity-match";
import { revalidateObjectDefinitions } from "../agent-work/subscriptions/object-bindings";
import { activityActorView, joinActivityActorPerson } from "./actor-views";
import { visibleConversations } from "../messaging/access";
import { conversationName } from "../messaging/channel-record";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { objectEventColumns } from "../objects/events/columns";
import { nativeObjectDefinition } from "../objects/native";
import { workChangeHints, workHint } from "../realtime/routing";
import { notifyAssignment } from "./events";
import { entityActivity } from "./schema";
import { and, asc, desc, eq, exists, gte, isNull, lt, or, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** A record the caller has already checked, so the writer need not read its access again. */
export type CheckedEntity = {
  entityId: string;
  entityType: EntityType;
  /** The record's access container, when the caller knows it. A task's is its project. */
  accessEntityId?: string;
};

/** Internal writer data; the public activity codec deliberately strips these properties. */
type NativeActivityInput = ActivityInput & {
  objectChanges?: ObjectChange[];
  variantChange?: VariantChange;
  objectOnly?: boolean;
};

/** Actions that can move a task or deal into or out of its responsible person's Focus. */
const focusActions = new Set<string>([
  "created",
  "created_from_message",
  "archived",
  "restored",
  "status_changed",
  "assignee_changed",
  "due_date_changed",
  "project_changed",
  "owner_changed",
  "stage_changed",
]);

/** Whether an event can change Focus: due tasks and overdue deals of their responsible person. */
function changesFocus(event: {
  entityType: EntityType;
  action: string;
  changedFields: readonly string[];
}) {
  if (event.entityType !== "task" && event.entityType !== "deal") return false;
  return focusActions.has(event.action) || event.changedFields.includes("expectedCloseDate");
}

/** Records one change by the scope's actor. See `recordActivities`. */
export async function recordActivity(
  ctx: RepositoryContext,
  input: NativeActivityInput,
  checked?: CheckedEntity | { entity: CheckedEntity },
) {
  const [event] = await recordActivities(ctx, [input], checked ? [checked] : []);
  return event!;
}

/**
 * Records changes by the scope's actor, in order, in the caller's transaction. The actor must be
 * able to view each record and each related record, unless the caller passes it as checked.
 */
export async function recordActivities(
  ctx: RepositoryContext,
  inputs: NativeActivityInput[],
  checked: (CheckedEntity | { entity: CheckedEntity })[] = [],
  /**
   * The aspects each record's hint names, when the caller knows the change is narrower than a
   * detail change, such as a table whose rows changed. Defaults to detail and activity. No
   * aspects means the caller sends the record's hint itself.
   */
  aspects: (entityId: string) => RecordAspect[] | undefined = () => undefined,
) {
  const values = inputs.map(
    ({ objectChanges: _changes, variantChange: _variant, objectOnly: _only, ...input }) => {
      const parsed = activityInput.safeParse(input);
      if (!parsed.success) throw new ValidationError("Invalid activity.");
      return parsed.data;
    },
  );
  if (!values.length) return [];
  const known = checked.map((item) => ("entity" in item ? item.entity : item));
  const types = new Map(known.map((entity) => [entity.entityId, entity.entityType] as const));
  const containers = new Map(
    known.flatMap((entity) =>
      entity.accessEntityId ? [[entity.entityId, entity.accessEntityId] as const] : [],
    ),
  );
  const ids = [
    ...new Set(values.flatMap((value) => [value.entityId, value.relatedEntityId ?? []].flat())),
  ];
  const readable = await ctx.requireAccessAll(
    ids.filter((id) => !types.has(id)),
    "view",
  );
  for (const { entity } of readable) {
    types.set(entity.entityId, entity.entityType);
    containers.set(entity.entityId, entity.accessEntityId);
  }
  const patches = inputs.map((input) => {
    if (!input.objectChanges?.length) return undefined;
    const type = types.get(input.entityId);
    const definition = type && nativeObjectDefinition(ctx.scope.organizationId, type, appIds);
    if (!definition) throw new ValidationError("Unknown native object change.");
    const parsed = objectChange.array().safeParse(input.objectChanges);
    if (
      !parsed.success ||
      new Set(parsed.data.map((patch) => patch.fieldId)).size !== input.objectChanges.length
    )
      throw new ValidationError("Invalid native object changes.");
    return objectChanges(
      definition,
      Object.fromEntries(parsed.data.map((patch) => [patch.fieldId, patch.before])),
      Object.fromEntries(parsed.data.map((patch) => [patch.fieldId, patch.after])),
    );
  });
  const rows = values.map((value) => {
    const entityType = types.get(value.entityId);
    if (!entityType) throw new AccessDeniedError();
    if (value.relatedEntityId && !types.has(value.relatedEntityId)) throw new AccessDeniedError();
    return {
      id: newId(),
      organizationId: ctx.scope.organizationId,
      // Rule activation and audit delivery use statement time, not the enclosing transaction's start.
      createdAt: sql`statement_timestamp()`,
      entityId: value.entityId,
      entityType,
      actorEntityId: ctx.scope.actorEntityId,
      action: value.action,
      changedFields: [...new Set(value.changedFields ?? [])].sort((left, right) =>
        left.localeCompare(right),
      ),
      relatedEntityId: value.relatedEntityId,
      conversationId: value.message?.conversationId,
      messageId: value.message?.messageId,
      requestId: value.requestId,
      changes: value.changes && { before: value.changes.before, after: value.changes.after },
    };
  });
  const privateChanges = new Map(
    rows.map((row, index) => [
      row.id,
      {
        objectOnly: inputs[index]?.objectOnly,
        objectChanges: patches[index],
        variantChange: inputs[index]?.variantChange,
      },
    ]),
  );
  const inserted = await ctx.db
    .insert(entityActivity)
    .values(rows)
    .returning({
      id: entityActivity.id,
      hasTaskWork,
      entityId: entityActivity.entityId,
      entityType: entityActivity.entityType,
      action: entityActivity.action,
      changedFields: entityActivity.changedFields,
      // Read the entity header once per inserted row instead of three separate entity lookups.
      header: sql<{
        responsibleActorEntityId: string | null;
        accessEntityId: string | null;
        responsibleUserId: string | null;
      } | null>`(
        SELECT json_build_object(
          'responsibleActorEntityId', re.responsible_actor_entity_id,
          'accessEntityId', re.access_entity_id,
          'responsibleUserId', ra.user_id
        )
        FROM entities re
        LEFT JOIN actors ra ON ra.organization_id = re.organization_id
          AND ra.entity_id = re.responsible_actor_entity_id
        WHERE re.organization_id = entity_activity.organization_id
          AND re.entity_id = entity_activity.entity_id
      )`,
      ...responsibleColumns(entityActivity),
      ...objectEventColumns(entityActivity),
      ...subscriptionColumns(entityActivity),
    });
  const insertedById = new Map(inserted.map((row) => [row.id, row]));
  const written = rows.map(({ id }) => {
    const { header, ...row } = insertedById.get(id)!;
    return {
      ...row,
      responsibleActorEntityId: header?.responsibleActorEntityId ?? null,
      accessEntityId: header?.accessEntityId ?? null,
      responsibleUserId: header?.responsibleUserId ?? null,
      ...privateChanges.get(id),
    };
  });
  await revalidateObjectDefinitions(
    ctx,
    written.flatMap((event) => (event.objectDefinitionBound ? [event.entityId] : [])),
  );
  for (const event of written)
    if (event.accessEntityId && !containers.has(event.entityId))
      containers.set(event.entityId, event.accessEntityId);
  const { items: woken, delivered } = await admitResponsibleChanges(ctx, written);
  const subscribed = await matchActivities(
    ctx.db,
    ctx.scope.organizationId,
    ctx.scope.actorEntityId,
    written,
    new Set([
      ...woken.flatMap((item) => {
        const ref = item.sourceRef;
        return ref.source === "record_event"
          ? [
              `${item.userAgentId}:${ref.activityId}`,
              `${item.userAgentId}:record:${written.find((event) => event.id === ref.activityId)?.entityId}`,
            ]
          : [];
      }),
      // An external agent made responsible got the event as a record_responsible item.
      ...delivered.map(
        (delivery) => `${delivery.assistantId}:${delivery.sourceRef.activityIds?.[0]}`,
      ),
    ]),
    undefined,
    ctx.scope.turnId,
  );
  for (const hint of subscribed) ctx.effects.hint(hint);
  await taskWorkChanged(ctx, written);
  const statusOnlyTasks = new Map<string, boolean>();
  for (const row of rows)
    if (row.entityType === "task")
      statusOnlyTasks.set(
        row.entityId,
        statusOnlyTasks.get(row.entityId) !== false &&
          row.action === "status_changed" &&
          !row.changedFields.length,
      );
  for (const row of rows) {
    const named: RecordAspect[] =
      aspects(row.entityId) ??
      (statusOnlyTasks.get(row.entityId) ? ["activity"] : ["detail", "activity"]);
    if (named.length)
      ctx.effects.hint(
        recordHint(
          ctx.scope.organizationId,
          {
            entityId: row.entityId,
            entityType: row.entityType,
            accessEntityId: containers.get(row.entityId),
          },
          named,
        ),
      );
  }
  // Self-edits are visible here; the person's other workspaces refresh at the backstop.
  for (const event of written)
    if (
      event.responsibleUserId &&
      event.responsibleActorEntityId !== ctx.scope.actorEntityId &&
      changesFocus(event)
    )
      ctx.effects.hint(attentionHint(event.responsibleUserId, ctx.scope.organizationId));
  for (const event of written) {
    const record: RecordType = recordTypes[event.entityType];
    if (
      record.responsible &&
      (event.action === "created" || event.action === record.responsible.changed)
    )
      await notifyAssignment(ctx, event.entityId, event.responsibleActorEntityId, event.id);
  }
  const tasks = new Set(rows.flatMap((row) => (row.entityType === "task" ? [row.entityId] : [])));
  const projects = new Map<string, string[]>();
  const unplaced = [];
  for (const task of tasks) {
    const project = containers.get(task);
    if (project) projects.set(project, [...(projects.get(project) ?? []), task]);
    else unplaced.push(task);
  }
  for (const [project, ids] of projects)
    ctx.effects.hint(
      workHint(
        ctx.scope.organizationId,
        project,
        ids,
        "tasks",
        ids.every((id) => statusOnlyTasks.get(id)) ? ["status"] : undefined,
      ),
    );
  for (const hint of await workChangeHints(ctx.db, ctx.scope.organizationId, unplaced))
    ctx.effects.hint(hint);
  return written.map(({ id, action }) => ({ id, action }));
}

/** An event as the reader of the record sees it, with the audit fields only trusted code shows. */
export type StoredActivity = Activity & {
  actorEntityId: string;
  requestId: string | null;
  changes: { before: unknown; after: unknown } | null;
};

export type ActivityListOptions = ActivityPageOptions & {
  /** Oldest first, after this event ID, instead of newest first. */
  after?: string;
  since?: Date;
  until?: Date;
  /** The person whose conversations decide which message events show. */
  userId?: string;
  /** Also read the values before and after each change, which only history tools show. */
  changes?: boolean;
};

const childRecord = alias(entities, "activity_child_record");

/**
 * The history of a record the reader can view. An event is hidden when the reader cannot view
 * its related record, unless that record is a child of this one, or cannot read its message.
 */
export async function listActivity(
  ctx: RepositoryContext,
  entityId: string,
  {
    after,
    since,
    until,
    userId = ctx.scope.userId,
    changes = false,
    ...page
  }: ActivityListOptions = {},
): Promise<{ items: StoredActivity[]; nextCursor: ActivityPage["nextCursor"] }> {
  const parsed = activityPageOptions.safeParse(page);
  if (!parsed.success) throw new ValidationError("Invalid activity cursor or limit.");
  if (entityCursor(after) && parsed.data.before) throw new ValidationError("Invalid cursor.");
  await ctx.requireAccess(entityId, "view");
  const { before, limit = 50 } = parsed.data;
  const { organizationId } = ctx.scope;
  const order = (event: { id: SQLWrapper; createdAt: SQLWrapper }) =>
    after !== undefined ? [asc(event.id)] : [desc(event.createdAt), desc(event.id)];
  const events = ctx.db
    .select({
      id: entityActivity.id,
      entityId: entityActivity.entityId,
      entityType: entityActivity.entityType,
      action: entityActivity.action,
      changedFields: entityActivity.changedFields,
      createdAt: entityActivity.createdAt,
      actorEntityId: entityActivity.actorEntityId,
      relatedEntityId: entityActivity.relatedEntityId,
      conversationId: entityActivity.conversationId,
      messageId: entityActivity.messageId,
      requestId: entityActivity.requestId,
      changes: changes
        ? entityActivity.changes
        : sql<StoredActivity["changes"]>`NULL`.as("changes"),
      cursorCreatedAt:
        sql<string>`to_char(${entityActivity.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
          "cursor_created_at",
        ),
    })
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.organizationId, organizationId),
        eq(entityActivity.entityId, entityId),
        or(
          isNull(entityActivity.relatedEntityId),
          exists(
            ctx.db
              .select({ entityId: childRecord.entityId })
              .from(childRecord)
              .where(
                and(
                  eq(childRecord.organizationId, entityActivity.organizationId),
                  eq(childRecord.entityId, entityActivity.relatedEntityId),
                  eq(childRecord.accessEntityId, entityActivity.entityId),
                ),
              ),
          ),
          ctx.readable(entityActivity.relatedEntityId),
        ),
        userId
          ? or(
              isNull(entityActivity.messageId),
              exists(
                ctx.db
                  .select({ id: messagingConversations.id })
                  .from(messagingConversations)
                  .where(
                    and(
                      eq(messagingConversations.id, entityActivity.conversationId),
                      visibleConversations(ctx.db, { userId, organizationId }),
                    ),
                  ),
              ),
            )
          : isNull(entityActivity.messageId),
        since ? gte(entityActivity.createdAt, since) : undefined,
        until ? lt(entityActivity.createdAt, until) : undefined,
        before
          ? sql`(${entityActivity.createdAt}, ${entityActivity.id}) < (${before.createdAt}::timestamptz, ${before.id}::uuid)`
          : undefined,
        after ? sql`${entityActivity.id} > ${after}::uuid` : undefined,
      ),
    )
    .orderBy(...order(entityActivity))
    .limit(limit + 1)
    .as("activity_page");
  const query = ctx.db
    .select({
      event: {
        id: events.id,
        entityId: events.entityId,
        entityType: events.entityType,
        action: events.action,
        changedFields: events.changedFields,
        createdAt: events.createdAt,
        actorEntityId: events.actorEntityId,
        relatedEntityId: events.relatedEntityId,
        conversationId: events.conversationId,
        messageId: events.messageId,
        requestId: events.requestId,
        changes: events.changes,
        cursorCreatedAt: events.cursorCreatedAt,
      },
      actorType: actors.type,
      agentName: userAgents.name,
      agentAvatar: userAgents.avatarCode,
      personName: user.name,
      personImage: sql<
        string | null
      >`case when ${actors.type} = 'human' and ${member.id} is not null then ${user.image} end`,
      threadId: messagingMessages.threadId,
      conversationName: conversationName(),
    })
    .from(events)
    .innerJoin(
      actors,
      and(eq(actors.organizationId, organizationId), eq(actors.entityId, events.actorEntityId)),
    )
    .$dynamic();
  const rows = await joinActivityActorPerson(query)
    .leftJoin(member, and(eq(member.userId, user.id), eq(member.organizationId, organizationId)))
    .leftJoin(
      messagingMessages,
      and(
        eq(messagingMessages.conversationId, events.conversationId),
        eq(messagingMessages.id, events.messageId),
      ),
    )
    .leftJoin(messagingConversations, eq(messagingConversations.id, events.conversationId))
    .orderBy(...order(events));
  const visible = rows.slice(0, limit);
  const last = visible.at(-1);
  return {
    items: visible.map(({ event, ...row }) => {
      const picture = managedPicture.safeParse(row.personImage);
      const item: StoredActivity = {
        id: event.id,
        entityId: event.entityId,
        action: event.action,
        label: activityLabel(event.entityType, event.action, event.changedFields),
        changedFields: event.changedFields,
        createdAt: event.createdAt.toISOString(),
        actor: {
          ...activityActorView(row.actorType, row.personName, row.agentName, row.agentAvatar),
          image: picture.success ? picture.data : null,
        },
        actorEntityId: event.actorEntityId,
        requestId: event.requestId,
        changes: event.changes,
      };
      if (event.relatedEntityId) item.relatedEntityId = event.relatedEntityId;
      if (event.messageId && event.conversationId)
        item.source = {
          messageId: event.messageId,
          conversationId: event.conversationId,
          threadId: row.threadId,
          conversationName: row.conversationName,
        };
      return item;
    }),
    nextCursor:
      after === undefined && rows.length > limit && last
        ? { createdAt: last.event.cursorCreatedAt, id: last.event.id }
        : null,
  };
}

/** The page that people and agents see: no actor IDs, request IDs or stored values. */
export function activityPage(page: Awaited<ReturnType<typeof listActivity>>): ActivityPage {
  return {
    items: page.items.map(
      ({ actorEntityId: _actor, requestId: _request, changes: _changes, ...item }) => item,
    ),
    nextCursor: page.nextCursor,
  };
}
