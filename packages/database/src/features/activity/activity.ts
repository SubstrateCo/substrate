import {
  activityInput,
  activityLabel,
  activityPageOptions,
  type Activity,
  type ActivityInput,
  type ActivityPage,
  type ActivityPageOptions,
} from "@substrate/contracts/activity";
import { managedPicture } from "@substrate/contracts/files/pictures";
import { attentionHint, recordHint, type RecordAspect } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";
import { recordTypes, type RecordType } from "@substrate/contracts/records";

import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { member } from "../../core/organizations/schema";
import { entityCursor, type RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { admitResponsibleChanges, responsibleColumns } from "../agent-work/admission/record-events";
import { matchActivities, subscriptionColumns } from "../agent-work/subscriptions/events/match";
import { crmActorView, joinCrmActorPerson } from "../crm/activity/actor-views";
import { deliverActivitiesToSubscriptions } from "../external-assistants/subscriptions/match";
import { externalSubscriptionColumns } from "../external-assistants/subscriptions/probes";
import { visibleConversations } from "../messaging/access";
import { messagingConversations, messagingMessages } from "../messaging/schema";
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
  input: ActivityInput,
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
  inputs: ActivityInput[],
  checked: (CheckedEntity | { entity: CheckedEntity })[] = [],
  /**
   * The aspects each record's hint names, when the caller knows the change is narrower than a
   * detail change, such as a table whose rows changed. Defaults to detail and activity. No
   * aspects means the caller sends the record's hint itself.
   */
  aspects: (entityId: string) => RecordAspect[] | undefined = () => undefined,
) {
  const values = inputs.map((input) => {
    const parsed = activityInput.safeParse(input);
    if (!parsed.success) throw new ValidationError("Invalid activity.");
    return parsed.data;
  });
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
  const rows = values.map((value) => {
    const entityType = types.get(value.entityId);
    if (!entityType) throw new AccessDeniedError();
    if (value.relatedEntityId && !types.has(value.relatedEntityId)) throw new AccessDeniedError();
    return {
      organizationId: ctx.scope.organizationId,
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
  const written = await ctx.db
    .insert(entityActivity)
    .values(rows)
    .returning({
      id: entityActivity.id,
      entityId: entityActivity.entityId,
      entityType: entityActivity.entityType,
      action: entityActivity.action,
      changedFields: entityActivity.changedFields,
      responsibleActorEntityId: sql<string | null>`(
        SELECT re.responsible_actor_entity_id FROM entities re
        WHERE re.organization_id = entity_activity.organization_id
          AND re.entity_id = entity_activity.entity_id
      )`,
      accessEntityId: sql<string | null>`(
        SELECT re.access_entity_id FROM entities re
        WHERE re.organization_id = entity_activity.organization_id
          AND re.entity_id = entity_activity.entity_id
      )`,
      responsibleUserId: sql<string | null>`(
        SELECT ra.user_id FROM entities re
        JOIN actors ra ON ra.organization_id = re.organization_id
          AND ra.entity_id = re.responsible_actor_entity_id
        WHERE re.organization_id = entity_activity.organization_id
          AND re.entity_id = entity_activity.entity_id
      )`,
      ...responsibleColumns(entityActivity),
      ...subscriptionColumns(entityActivity),
      ...externalSubscriptionColumns(entityActivity),
    });
  // A change that makes an agent responsible for a record can wake that agent.
  const woken = await admitResponsibleChanges(ctx, written);
  // Agents subscribed to these records hear about the change, unless it already woke them.
  const subscribed = await matchActivities(
    ctx.db,
    ctx.scope.organizationId,
    ctx.scope.actorEntityId,
    written,
    new Set(
      woken.flatMap((item) =>
        item.sourceRef.source === "record_event"
          ? [`${item.userAgentId}:${item.sourceRef.activityId}`]
          : [],
      ),
    ),
    undefined,
    ctx.scope.turnId,
  );
  for (const hint of subscribed) ctx.effects.hint(hint);
  // External assistants subscribed to these records get the change in their inbox.
  await deliverActivitiesToSubscriptions(
    ctx.db,
    ctx.scope.organizationId,
    ctx.scope.actorEntityId,
    written,
    ctx.scope.turnId,
  );
  for (const row of rows) {
    const named = aspects(row.entityId) ?? ["detail", "activity"];
    // No aspects: the caller hints this record itself.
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
  // The responsible person's Focus may now list or drop the record, in every workspace they see.
  // A person changing their own record sees it here; their other workspaces read it at the backstop.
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
  // Task views refresh from work hints; other records refresh from their callers' hints.
  const tasks = new Set(rows.flatMap((row) => (row.entityType === "task" ? [row.entityId] : [])));
  const projects = new Map<string, string[]>();
  const unplaced = [];
  for (const task of tasks) {
    const project = containers.get(task);
    if (project) projects.set(project, [...(projects.get(project) ?? []), task]);
    else unplaced.push(task);
  }
  for (const [project, ids] of projects)
    ctx.effects.hint(workHint(ctx.scope.organizationId, project, ids));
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
  // The page reads only this record's events, newest first along the page index, and stops at
  // the limit. The names, pictures and messages are joined to the page rows afterwards.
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
      // Microseconds, so the cursor names the exact position in the order of the page index.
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
      personName: user.name,
      personImage: sql<
        string | null
      >`case when ${actors.type} = 'human' and ${member.id} is not null then ${user.image} end`,
      threadId: messagingMessages.threadId,
      conversationName: messagingConversations.name,
    })
    .from(events)
    .innerJoin(
      actors,
      and(eq(actors.organizationId, organizationId), eq(actors.entityId, events.actorEntityId)),
    )
    .$dynamic();
  const rows = await joinCrmActorPerson(query)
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
          ...crmActorView(row.actorType, row.personName),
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
