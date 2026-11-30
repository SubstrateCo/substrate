import {
  recordActivityInput,
  recordActivityOptions,
  type RecordActivity,
  type RecordActivityInput,
  type RecordActivityOptions,
  type RecordActivityPage,
} from "@substrate/contracts/activity";

import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { RepositoryContext, type EntityAccess } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { crmActorView, joinCrmActorPerson } from "../crm/activity/actor-views";
import { recordActivityEvents } from "./record-activity.schema";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";

export async function recordActivity(
  ctx: RepositoryContext,
  input: RecordActivityInput,
  access?: Pick<EntityAccess, "entity">,
) {
  const [event] = await recordActivities(ctx, [input], access ? [access] : []);
  return event!;
}

export async function recordActivities(
  ctx: RepositoryContext,
  inputs: RecordActivityInput[],
  verified: Pick<EntityAccess, "entity">[] = [],
) {
  const values = inputs.map((input) => {
    const parsed = recordActivityInput.safeParse(input);
    if (!parsed.success) throw new ValidationError("Invalid CRM activity.");
    return parsed.data;
  });
  if (!values.length) return [];
  const ids = [
    ...new Set(
      values.flatMap((value) =>
        value.relatedEntityId ? [value.entityId, value.relatedEntityId] : [value.entityId],
      ),
    ),
  ];
  const types = new Map(verified.map(({ entity }) => [entity.entityId, entity.entityType]));
  const readable = await ctx.requireAccessAll(
    ids.filter((id) => !types.has(id)),
    "view",
  );
  for (const { entity } of readable) types.set(entity.entityId, entity.entityType);
  const rows = values.map((value) => {
    const entityType = types.get(value.entityId);
    if (!entityType) throw new AccessDeniedError();
    if (entityType !== "account" && entityType !== "contact" && entityType !== "deal")
      throw new ValidationError("Choose a CRM record.");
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
    };
  });
  return ctx.db
    .insert(recordActivityEvents)
    .values(rows)
    .returning({ id: recordActivityEvents.id });
}

export async function listRecordActivity(
  ctx: RepositoryContext,
  entityId: string,
  options: RecordActivityOptions = {},
  entityTypes: readonly string[] = ["account", "contact", "deal"],
): Promise<RecordActivityPage> {
  const parsed = recordActivityOptions.safeParse(options);
  if (!parsed.success) throw new ValidationError("Invalid CRM activity cursor or limit.");
  // Access checks the record's app: accounts and deals need CRM; contacts are core.
  const { entity } = await ctx.requireAccess(entityId, "view");
  if (!entityTypes.includes(entity.entityType)) throw new ValidationError("Choose a CRM record.");
  const { before, limit = 50 } = parsed.data;
  const events = ctx.db
    .select({
      id: recordActivityEvents.id,
      entityId: recordActivityEvents.entityId,
      action: recordActivityEvents.action,
      changedFields: recordActivityEvents.changedFields,
      relatedEntityId: recordActivityEvents.relatedEntityId,
      createdAt: recordActivityEvents.createdAt,
      cursorCreatedAt: sql<string>`to_char(${recordActivityEvents.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      actorType: actors.type,
      personName: user.name,
    })
    .from(recordActivityEvents)
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, recordActivityEvents.organizationId),
        eq(actors.entityId, recordActivityEvents.actorEntityId),
      ),
    )
    .$dynamic();
  const rows = await joinCrmActorPerson(events)
    .where(
      and(
        eq(recordActivityEvents.organizationId, ctx.scope.organizationId),
        eq(recordActivityEvents.entityId, entityId),
        ctx.readable(recordActivityEvents.entityId),
        or(
          isNull(recordActivityEvents.relatedEntityId),
          ctx.readable(recordActivityEvents.relatedEntityId),
        ),
        before
          ? sql`(${recordActivityEvents.createdAt}, ${recordActivityEvents.id}) < (${before.createdAt}::timestamptz, ${before.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(recordActivityEvents.createdAt), desc(recordActivityEvents.id))
    .limit(limit + 1);
  const visible = rows.slice(0, limit);
  const last = visible.at(-1);
  return {
    items: visible.map((row) => {
      const item: RecordActivity = {
        id: row.id,
        entityId: row.entityId,
        action: row.action,
        changedFields: row.changedFields,
        createdAt: row.createdAt.toISOString(),
        actor: crmActorView(row.actorType, row.personName),
      };
      if (row.relatedEntityId) item.relatedEntityId = row.relatedEntityId;
      return item;
    }),
    nextCursor:
      rows.length > limit && last ? { createdAt: last.cursorCreatedAt, id: last.id } : null,
  };
}
