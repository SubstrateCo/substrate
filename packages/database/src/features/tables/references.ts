import {
  isReferenceableType,
  writtenCellValue,
  type RecordReference,
  type RowCells,
  type RowValues,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { requireOpenAccess } from "../../core/entities/archive";
import { accessContainerOn, displayTitle } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import { entityAppsEnabled } from "../../core/permissions/app-visibility";
import { readableJoinedEntity } from "../../core/permissions/visibility";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { tableColumns, tableRowReferences, tableRows } from "./schema";
import { and, asc, eq, inArray, isNull, sql, type SQLWrapper } from "drizzle-orm";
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
      entityAppsEnabled(ctx.scope.organizationId, entities.entityType, ctx.scope.disabledApps),
    ),
    container: and(accessContainerOn(container), isNull(container.deletedAt)),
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
      title: sql<
        string | null
      >`CASE WHEN ${readableJoinedEntity(ctx.scope, entities, container, "view")}
        THEN ${displayTitle()} ELSE NULL END`,
      note: sql<
        string | null
      >`CASE WHEN ${readableJoinedEntity(ctx.scope, entities, container, "view")}
        THEN ${tableRowReferences.note} ELSE NULL END`,
    })
    .from(tableRowReferences)
    .innerJoin(
      tableColumns,
      and(
        eq(tableColumns.organizationId, tableRowReferences.organizationId),
        eq(tableColumns.tableEntityId, tableRowReferences.tableEntityId),
        eq(tableColumns.id, tableRowReferences.columnId),
        sql`${tableColumns.definition}->>'type' = 'record'`,
        sql`coalesce((${tableColumns.definition}->>'retired')::boolean, false) = false`,
      ),
    )
    .innerJoin(entities, live.record)
    .innerJoin(container, live.container)
    .where(
      and(
        eq(tableRowReferences.organizationId, ctx.scope.organizationId),
        inArray(tableRowReferences.rowEntityId, rowIds),
        ctx.readable(tableRowReferences.rowEntityId, "view", "table_row"),
        columnIds ? inArray(tableRowReferences.columnId, columnIds) : undefined,
      ),
    )
    .orderBy(asc(tableRowReferences.columnId), asc(tableRowReferences.position));
  for (const item of references) {
    // Writes allow only referenceable types; a type that stops being one drops out.
    const entityType = item.entityType;
    if (!isReferenceableType(entityType)) continue;
    const row = cells.get(item.rowId) ?? {};
    const reference: RecordReference = {
      entityType,
      entityId: item.entityId,
      title: item.title,
    };
    if (item.note !== null) reference.note = item.note;
    (row[item.columnId] ??= []).push(reference);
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

/** The cells one row write sets or clears. */
export interface CellWrite {
  rowId: string;
  set: RowValues;
  clear: string[];
  /** The row was created in this write, so its cells hold no references yet. */
  fresh: boolean;
}

/** `(row, column)` pairs, to match the cells of many rows in one statement. */
export function cellPairs(
  rowColumn: SQLWrapper,
  columnColumn: SQLWrapper,
  cells: { rowId: string; columnId: string }[],
) {
  return sql`(${rowColumn}, ${columnColumn}) IN (${sql.join(
    cells.map((cell) => sql`(${cell.rowId}::uuid, ${cell.columnId}::uuid)`),
    sql`, `,
  )})`;
}

/**
 * Replaces the record cells that each write's `set` or `clear` names, for all rows in one set of
 * statements. A record newly added to a cell must be one the writer can open, of a type the column
 * allows, and not archived. A reference already in the cell may stay even when the writer cannot
 * open it. Runs in the row write's transaction, after the caller checked edit access on the table.
 */
export async function writeReferences(
  ctx: RepositoryContext,
  tableId: string,
  columns: TableColumn[],
  writes: CellWrite[],
) {
  const cells = writes.flatMap((write) =>
    columns.flatMap((column) =>
      column.type === "record" &&
      (Object.hasOwn(write.set, column.id) || write.clear.includes(column.id))
        ? [{ write, column, rowId: write.rowId, columnId: column.id }]
        : [],
    ),
  );
  if (!cells.length) return;
  const bindings = await ctx.db
    .select({
      columnId: tableColumns.id,
      targetTableId: tableColumns.referenceTargetTableId,
      targetKey: tableColumns.referenceTargetKey,
      multiple: tableColumns.referenceMultiple,
    })
    .from(tableColumns)
    .where(
      and(
        eq(tableColumns.organizationId, ctx.scope.organizationId),
        eq(tableColumns.tableEntityId, tableId),
        inArray(tableColumns.id, [...new Set(cells.map((cell) => cell.columnId))]),
      ),
    );
  const bindingById = new Map(bindings.map((binding) => [binding.columnId, binding]));
  for (const cell of cells) {
    const binding = bindingById.get(cell.columnId);
    if (!binding) throw new ValidationError("The reference field no longer exists.");
    const value = cell.write.set[cell.columnId];
    if (Array.isArray(value) && !binding.multiple && value.length > 1)
      throw new ValidationError("A single-record field accepts only one record.");
  }
  const chosen = ({ write, column }: (typeof cells)[number]) => {
    const value = write.set[column.id];
    return Array.isArray(value) ? value : [];
  };
  const replaced = cells.filter((cell) => !cell.write.fresh);
  const replacedCells = replaced.length
    ? and(
        eq(tableRowReferences.organizationId, ctx.scope.organizationId),
        cellPairs(tableRowReferences.rowEntityId, tableRowReferences.columnId, replaced),
      )
    : undefined;
  const current = replacedCells
    ? await ctx.db
        .select({
          rowId: tableRowReferences.rowEntityId,
          columnId: tableRowReferences.columnId,
          entityId: tableRowReferences.referencedEntityId,
          note: tableRowReferences.note,
        })
        .from(tableRowReferences)
        .where(replacedCells)
    : [];
  const kept = new Set(current.map((item) => `${item.rowId}:${item.columnId}:${item.entityId}`));
  const notes = new Map(
    current.map((item) => [`${item.rowId}:${item.columnId}:${item.entityId}`, item.note]),
  );
  const added = cells.flatMap((cell) =>
    chosen(cell)
      .filter((entityId) => !kept.has(`${cell.rowId}:${cell.columnId}:${entityId}`))
      .map((entityId) => ({ column: cell.column, entityId })),
  );
  if (added.length) {
    const accesses = await requireReadable(ctx, [...new Set(added.map((item) => item.entityId))]);
    const byId = new Map(accesses.map((access) => [access.entity.entityId, access]));
    for (const { column, entityId } of added) {
      const access = byId.get(entityId);
      if (!access) throw new ValidationError(unavailable);
      const record = access.entity;
      if (!column.types.some((type) => type === record.entityType))
        throw new ValidationError(
          `"${column.name}" references ${column.types.join(", ")}, not ${record.entityType}. Choose a record of an allowed type.`,
        );
      requireOpenAccess(access, "An archived record cannot be added to a cell. Restore it first.");
    }
  }
  const constrained = cells.filter(
    (cell) => bindingById.get(cell.columnId)!.targetTableId !== null,
  );
  const targetIds = [...new Set(constrained.flatMap(chosen))];
  const targets = targetIds.length
    ? await ctx.db
        .select({ entityId: tableRows.entityId, tableId: tableRows.tableEntityId })
        .from(tableRows)
        .where(
          and(
            eq(tableRows.organizationId, ctx.scope.organizationId),
            inArray(tableRows.entityId, targetIds),
          ),
        )
    : [];
  const targetById = new Map(targets.map((target) => [target.entityId, target.tableId]));
  for (const cell of constrained)
    for (const entityId of chosen(cell))
      if (targetById.get(entityId) !== bindingById.get(cell.columnId)!.targetTableId)
        throw new ValidationError(
          `"${cell.column.name}" references rows of its configured table only.`,
        );
  if (replacedCells) await ctx.db.delete(tableRowReferences).where(replacedCells);
  const rows = cells.flatMap((cell) =>
    chosen(cell).map((referencedEntityId, position) => ({
      organizationId: ctx.scope.organizationId,
      tableEntityId: tableId,
      rowEntityId: cell.rowId,
      columnId: cell.columnId,
      referencedEntityId,
      referencedTableEntityId: bindingById.get(cell.columnId)!.targetTableId,
      referenceTargetKey: bindingById.get(cell.columnId)!.targetKey,
      referenceMultiple: bindingById.get(cell.columnId)!.multiple,
      position,
      note: notes.get(`${cell.rowId}:${cell.columnId}:${referencedEntityId}`) ?? null,
    })),
  );
  if (rows.length) await ctx.db.insert(tableRowReferences).values(rows);
}

/** Notes belong to an existing reference, not to the whole cell or the referenced record. */
export async function writeReferenceNotes(
  ctx: RepositoryContext,
  tableId: string,
  columns: TableColumn[],
  writes: {
    rowId: string;
    referenceNotes?: { fieldId: string; entityId: string; note: string }[];
  }[],
) {
  const notes = writes.flatMap(({ rowId, referenceNotes }) =>
    (referenceNotes ?? []).map((note) => ({ ...note, rowId })),
  );
  if (!notes.length) return;
  const key = (note: { rowId: string; fieldId: string; entityId: string }) =>
    `${note.rowId}:${note.fieldId}:${note.entityId}`;
  if (new Set(notes.map(key)).size !== notes.length)
    throw new ValidationError("Change each reference note only once in a row.");
  const fields = new Set(
    columns.flatMap((column) => (column.type === "record" && !column.retired ? [column.id] : [])),
  );
  if (notes.some((note) => !fields.has(note.fieldId)))
    throw new ValidationError("Reference notes require an active record field.");
  await requireReadable(ctx, [...new Set(notes.flatMap((note) => [note.rowId, note.entityId]))]);
  const current = await ctx.db
    .select({
      rowId: tableRowReferences.rowEntityId,
      fieldId: tableRowReferences.columnId,
      entityId: tableRowReferences.referencedEntityId,
    })
    .from(tableRowReferences)
    .where(
      and(
        eq(tableRowReferences.organizationId, ctx.scope.organizationId),
        eq(tableRowReferences.tableEntityId, tableId),
        cellPairs(
          tableRowReferences.rowEntityId,
          tableRowReferences.columnId,
          notes.map((note) => ({ rowId: note.rowId, columnId: note.fieldId })),
        ),
      ),
    );
  const existing = new Set(current.map(key));
  if (notes.some((note) => !existing.has(key(note))))
    throw new ValidationError("Reference notes require a record linked in that field.");
  const changes = JSON.stringify(
    notes.map((note) => ({
      row_id: note.rowId,
      field_id: note.fieldId,
      entity_id: note.entityId,
      note: note.note || null,
    })),
  );
  await ctx.db
    .update(tableRowReferences)
    .set({ note: sql`reference_note.note` })
    .from(
      sql`jsonb_to_recordset(${changes}::jsonb) AS reference_note(row_id uuid, field_id uuid, entity_id uuid, note text)`,
    )
    .where(
      and(
        eq(tableRowReferences.organizationId, ctx.scope.organizationId),
        eq(tableRowReferences.tableEntityId, tableId),
        sql`${tableRowReferences.rowEntityId} = reference_note.row_id`,
        sql`${tableRowReferences.columnId} = reference_note.field_id`,
        sql`${tableRowReferences.referencedEntityId} = reference_note.entity_id`,
      ),
    );
}
