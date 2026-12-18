import { recordTypes } from "@substrate/contracts/records";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { AccessDeniedError, ValidationError } from "../../errors";
import type { EntityAccess, RepositoryContext } from "../repository-context";
import { accessContainerOn } from "./header";
import { entities } from "./schema";
import { and, eq, isNotNull, isNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export const archivedRecordMessage = "Restore the archived record first.";

/** Rejects a change to an archived record. `entity` comes from an access check. */
export function requireUnarchived(
  entity: Pick<typeof entities.$inferSelect, "archivedAt">,
  message = archivedRecordMessage,
) {
  if (entity.archivedAt) throw new ValidationError(message);
}

/**
 * Rejects a change to an archived record, or to a record in an archived container, using the
 * container already read by `requireAccess` without a second query.
 */
export function requireOpenAccess(
  access: Pick<EntityAccess, "entity" | "container">,
  message?: string,
) {
  if (message) requireUnarchived(access.entity, message);
  if (access.container.archivedAt)
    throw new ValidationError(
      `Restore the ${recordTypes[access.container.entityType].label.toLowerCase()} first.`,
    );
  requireUnarchived(access.entity);
}

/** Rejects a change to an archived record that this transaction has not checked access on. */
export async function requireUnarchivedId(
  ctx: RepositoryContext,
  entityId: string,
  message = archivedRecordMessage,
) {
  const [row] = await ctx.db
    .select({ archivedAt: entities.archivedAt })
    .from(entities)
    .where(
      and(eq(entities.organizationId, ctx.scope.organizationId), eq(entities.entityId, entityId)),
    );
  if (row) requireUnarchived(row, message);
}

/**
 * Rejects a change to an archived record, or to a record in an archived container, such as a
 * task in an archived project. Check access first, so only readers learn why.
 */
export async function requireOpenRecord(ctx: RepositoryContext, entityId: string) {
  const container = alias(entities, "open_record_container");
  const [row] = await ctx.db
    .select({
      archivedAt: entities.archivedAt,
      containerArchivedAt: container.archivedAt,
      containerType: container.entityType,
    })
    .from(entities)
    .innerJoin(container, accessContainerOn(container))
    .where(
      and(eq(entities.organizationId, ctx.scope.organizationId), eq(entities.entityId, entityId)),
    );
  if (!row) throw new AccessDeniedError();
  requireUnarchived(row);
  if (row.containerArchivedAt)
    throw new ValidationError(
      `Restore the ${recordTypes[row.containerType].label.toLowerCase()} first.`,
    );
}

/**
 * Neither the entity nor its access container is archived, so it takes edits. A child, such as
 * an interaction, is archived with its container.
 */
export function unarchivedCondition(organizationId: SQLWrapper | string, entityId: SQLWrapper) {
  return sql`NOT EXISTS (SELECT 1 FROM ${entities} AS "archived_record"
    JOIN ${entities} AS "archived_container"
      ON "archived_container"."organization_id" = "archived_record"."organization_id"
      AND "archived_container"."entity_id" = "archived_record"."access_entity_id"
    WHERE "archived_record"."organization_id" = ${organizationId}
      AND "archived_record"."entity_id" = ${entityId}
      AND ("archived_record"."archived_at" IS NOT NULL
        OR "archived_container"."archived_at" IS NOT NULL))`;
}

/** Filters `entities` rows, or a header alias's rows, by archive state. */
export function archiveFilter(
  header: { archivedAt: SQLWrapper },
  state: RecordArchiveState = "active",
): SQL | undefined {
  if (state === "all") return undefined;
  return state === "archived" ? isNotNull(header.archivedAt) : isNull(header.archivedAt);
}

/**
 * Archives or restores a record. Returns false when it already had that state. Call with the
 * entity verified for edit or for organization cleanup in the current transaction.
 */
export async function setArchived(
  ctx: RepositoryContext,
  { entity }: Pick<EntityAccess, "entity">,
  archived: boolean,
) {
  if (!recordTypes[entity.entityType].archive)
    throw new ValidationError("This record cannot be archived.");
  const now = new Date();
  const [changed] = await ctx.db
    .update(entities)
    .set({
      archivedAt: archived ? now : null,
      archivedByActorEntityId: archived ? ctx.scope.actorEntityId : null,
      updatedAt: now,
    })
    .where(
      and(
        eq(entities.organizationId, ctx.scope.organizationId),
        eq(entities.entityId, entity.entityId),
        archived ? isNull(entities.archivedAt) : isNotNull(entities.archivedAt),
      ),
    )
    .returning({ entityId: entities.entityId });
  return !!changed;
}
