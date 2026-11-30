import {
  isReferenceableType,
  writtenCellValue,
  type RecordReference,
  type RowCells,
  type RowValues,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { requireUnarchived } from "../../core/entities/archive";
import { displayTitle } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import { entityAppsEnabled } from "../../core/permissions/app-visibility";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { tableRowReferences } from "./schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

const container = alias(entities, "reference_container");

/**
 * Joins each reference to its record. A deleted record, or one in a deleted container, drops
 * out of the cell, and so does a record of an app the organization turned off.
 */
function liveReferences(ctx: RepositoryContext) {
  return {
    record: and(
      eq(entities.organizationId, tableRowReferences.organizationId),
      eq(entities.entityId, tableRowReferences.referencedEntityId),
      isNull(entities.deletedAt),
      entityAppsEnabled(ctx.scope.organizationId, entities.entityType),
    ),
    container: and(
      eq(container.organizationId, entities.organizationId),
      eq(container.entityId, entities.accessEntityId),
      isNull(container.deletedAt),
    ),
  };
}

/**
 * The record cells of rows the reader can open, in cell order. A record the reader cannot open
 * keeps its place with no title, so the reader sees that something is there but not what.
 */
export async function readReferences(
  ctx: RepositoryContext,
  rowIds: string[],
  columnIds?: string[],
) {
  const cells = new Map<string, Record<string, RecordReference[]>>();
  if (!rowIds.length) return cells;
  const live = liveReferences(ctx);
  const references = await ctx.db
    .select({
      rowId: tableRowReferences.rowEntityId,
      columnId: tableRowReferences.columnId,
      entityId: tableRowReferences.referencedEntityId,
      entityType: entities.entityType,
      title: displayTitle(),
      readable: sql<boolean>`${ctx.readable(tableRowReferences.referencedEntityId)}`,
    })
    .from(tableRowReferences)
    .innerJoin(entities, live.record)
    .innerJoin(container, live.container)
    .where(
      and(
        eq(tableRowReferences.organizationId, ctx.scope.organizationId),
        inArray(tableRowReferences.rowEntityId, rowIds),
        columnIds ? inArray(tableRowReferences.columnId, columnIds) : undefined,
      ),
    )
    .orderBy(asc(tableRowReferences.columnId), asc(tableRowReferences.position));
  for (const item of references) {
    // Writes allow only referenceable types; a type that stops being one drops out.
    const entityType = item.entityType;
    if (!isReferenceableType(entityType)) continue;
    const row = cells.get(item.rowId) ?? {};
    (row[item.columnId] ??= []).push({
      entityType,
      entityId: item.entityId,
      title: item.readable ? item.title : null,
    });
    cells.set(item.rowId, row);
  }
  return cells;
}

/** Row cells as they are written and recorded in activity: record cells hold record IDs. */
export function storedValues(values: RowCells): RowValues {
  return Object.fromEntries(
    Object.entries(values).flatMap(([id, value]) => {
      const written = writtenCellValue(value);
      return written === undefined ? [] : [[id, written]];
    }),
  );
}

const unavailable =
  "A referenced record is unavailable. Reference only records you can open in this workspace.";

async function requireReadable(ctx: RepositoryContext, entityIds: string[]) {
  try {
    return await ctx.requireAccessAll(entityIds, "view");
  } catch (error) {
    if (error instanceof AccessDeniedError || error instanceof AppDisabledError)
      throw new ValidationError(unavailable);
    throw error;
  }
}

/**
 * Replaces the record cells that `set` or `clear` names. A record newly added to a cell must be
 * one the writer can open, of a type the column allows, and not archived. A reference already in
 * the cell may stay even when the writer cannot open it. Runs in the row write's transaction,
 * after the caller checked edit access on the table.
 */
export async function writeReferences(
  ctx: RepositoryContext,
  tableId: string,
  rowId: string,
  columns: TableColumn[],
  set: RowValues,
  clear: string[],
) {
  const changed = columns.flatMap((column) =>
    column.type === "record" && (Object.hasOwn(set, column.id) || clear.includes(column.id))
      ? [column]
      : [],
  );
  if (!changed.length) return;
  const chosen = (column: TableColumn) => {
    const value = set[column.id];
    return Array.isArray(value) ? value : [];
  };
  const current = await ctx.db
    .select({
      columnId: tableRowReferences.columnId,
      entityId: tableRowReferences.referencedEntityId,
    })
    .from(tableRowReferences)
    .where(
      and(
        eq(tableRowReferences.organizationId, ctx.scope.organizationId),
        eq(tableRowReferences.rowEntityId, rowId),
        inArray(
          tableRowReferences.columnId,
          changed.map((column) => column.id),
        ),
      ),
    );
  const kept = new Set(current.map((item) => `${item.columnId}:${item.entityId}`));
  const added = changed.flatMap((column) =>
    chosen(column)
      .filter((entityId) => !kept.has(`${column.id}:${entityId}`))
      .map((entityId) => ({ column, entityId })),
  );
  if (added.length) {
    const accesses = await requireReadable(
      ctx,
      added.map((item) => item.entityId),
    );
    const records = new Map(accesses.map((access) => [access.entity.entityId, access.entity]));
    for (const { column, entityId } of added) {
      const record = records.get(entityId);
      if (!record) throw new ValidationError(unavailable);
      if (!column.types.some((type) => type === record.entityType))
        throw new ValidationError(
          `"${column.name}" references ${column.types.join(", ")}, not ${record.entityType}. Choose a record of an allowed type.`,
        );
      requireUnarchived(record, "An archived record cannot be added to a cell. Restore it first.");
    }
  }
  await ctx.db.delete(tableRowReferences).where(
    and(
      eq(tableRowReferences.organizationId, ctx.scope.organizationId),
      eq(tableRowReferences.rowEntityId, rowId),
      inArray(
        tableRowReferences.columnId,
        changed.map((column) => column.id),
      ),
    ),
  );
  const rows = changed.flatMap((column) =>
    chosen(column).map((referencedEntityId, position) => ({
      organizationId: ctx.scope.organizationId,
      tableEntityId: tableId,
      rowEntityId: rowId,
      columnId: column.id,
      referencedEntityId,
      position,
    })),
  );
  if (rows.length) await ctx.db.insert(tableRowReferences).values(rows);
}
