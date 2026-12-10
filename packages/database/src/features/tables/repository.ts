import type { ActivityAction, ActivityInput } from "@substrate/contracts/activity";
import { realtimeTaskLimit, recordHint, type RecordAspect } from "@substrate/contracts/realtime";
import type { TableActivityAction } from "@substrate/contracts/tables/activity";
import {
  type RecordReference,
  createTable,
  updateTable,
  mutateRows,
  queryRows,
  shareTable,
  validateCellValue,
  type RowCells,
  type RowValues,
  type TableColumn,
  type TableView,
  type CreateTable,
  type UpdateTable,
  type MutateRows,
  type QueryRows,
  type ShareTable,
} from "@substrate/contracts/tables/input";

import { actorDisplayName } from "../../core/actors/display-name";
import { workspacePeople } from "../../core/actors/people";
import { actors } from "../../core/actors/schema";
import { requireAppsEnabled } from "../../core/apps/access";
import { displayTitle, headerAlias, headerOn } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import { changePermission, containerGrants } from "../../core/permissions/repository";
import {
  RepositoryContext,
  type AuthorizedAccess,
  type PermissionLevel,
} from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivities, type CheckedEntity } from "../activity/activity";
import { entityActivity } from "../activity/schema";
import { recordSource } from "../context/source";
import { deleteOwnedContainer, releaseDeletedRecords } from "../resources/deleted-records";
import { compileQuery } from "./query/query";
import {
  cellPairs,
  readReferences,
  storedValues,
  writeReferences,
  type CellWrite,
} from "./references";
import { dataTables, tableColumns, tableRowActors, tableRows } from "./schema";
import { primaryColumn, retitleRows, rowTitle } from "./titles";
import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";

type TableChange =
  | RowValues
  | { name: string; columns: TableColumn[]; views?: TableView[]; primaryColumnId: string | null }
  | { actorEntityId: string; level: PermissionLevel | null }
  | { actorEntityId: string; level: PermissionLevel }[]
  | null;

const tableHeader = headerAlias("table_header");
/** A select column's options as text, to see whether a rename changes row titles. */
const optionNames = (column: TableColumn | undefined) =>
  column?.type === "select"
    ? column.options.map((option) => `${option.id}:${option.name}`).join("\n")
    : "";
/**
 * The cells whose values differ, with each value before and after. A cell that is empty on one
 * side is absent from that side.
 */
function changedCells(before: RowValues, after: RowValues) {
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (id) => JSON.stringify(before[id]) !== JSON.stringify(after[id]),
  );
  const side = (values: RowValues) => {
    const kept: RowValues = {};
    for (const id of changed) {
      const value = values[id];
      if (value !== undefined) kept[id] = value;
    }
    return kept;
  };
  return { before: side(before), after: side(after) };
}
type TableAuditAction = Extract<
  ActivityAction,
  "created" | "updated" | "shared" | "unshared" | TableActivityAction
>;

function tableOperations(ctx: RepositoryContext) {
  const { db, scope } = ctx;
  const tableWhere = (id: string) =>
    and(eq(dataTables.organizationId, scope.organizationId), eq(dataTables.entityId, id));
  const rowWhere = (tableId: string, id: string) =>
    and(
      eq(tableRows.organizationId, scope.organizationId),
      eq(tableRows.tableEntityId, tableId),
      eq(tableRows.entityId, id),
    );
  async function columnsOf(tableId: string) {
    const columns = await db
      .select({ definition: tableColumns.definition })
      .from(tableColumns)
      .where(
        and(
          eq(tableColumns.organizationId, scope.organizationId),
          eq(tableColumns.tableEntityId, tableId),
        ),
      )
      .orderBy(asc(tableColumns.position));
    return columns.map((column) => column.definition);
  }
  /** The columns of each table, in one statement. Callers pass tables the reader can view. */
  async function columnsOfTables(tableIds: string[]) {
    const byTable = new Map<string, TableColumn[]>(tableIds.map((id) => [id, []]));
    if (!tableIds.length) return byTable;
    const columns = await db
      .select({ tableId: tableColumns.tableEntityId, definition: tableColumns.definition })
      .from(tableColumns)
      .where(
        and(
          eq(tableColumns.organizationId, scope.organizationId),
          inArray(tableColumns.tableEntityId, tableIds),
        ),
      )
      .orderBy(asc(tableColumns.position));
    for (const column of columns) byTable.get(column.tableId)?.push(column.definition);
    return byTable;
  }
  /** The table as `get` returns it, from a row and access this transaction already read. */
  async function describe(
    table: typeof dataTables.$inferSelect,
    access: { entity: { title: string }; level: PermissionLevel },
  ) {
    return {
      ...table,
      name: access.entity.title,
      columns: await columnsOf(table.entityId),
      members: await containerGrants(db, scope.organizationId, table.entityId),
      level: access.level,
    };
  }
  async function get(tableId: string) {
    const access = await ctx.requireAccess(tableId, "view", { type: "table" });
    const [table] = await db.select().from(dataTables).where(tableWhere(tableId));
    if (!table) throw new AccessDeniedError();
    return describe(table, access);
  }
  async function list() {
    await requireAppsEnabled(ctx, ["tables"]);
    return db
      .select({
        entityId: dataTables.entityId,
        name: tableHeader.title,
        rowCount: dataTables.rowCount,
        schemaVersion: dataTables.schemaVersion,
      })
      .from(dataTables)
      .innerJoin(tableHeader, headerOn(tableHeader, dataTables))
      .where(
        and(
          eq(dataTables.organizationId, scope.organizationId),
          ctx.readable(dataTables.entityId, "view", "table"),
        ),
      )
      .orderBy(tableHeader.title, dataTables.entityId);
  }
  async function availableActors(tableId: string) {
    await ctx.requireAccess(tableId, "view", { type: "table" });
    return workspaceActors();
  }
  /** The people who can be assigned in the workspace. Callers check access to the table. */
  async function workspaceActors() {
    const people = await workspacePeople(db, scope).orderBy(actorDisplayName(), actors.entityId);
    return people.map((person) => ({
      ...person,
      // SAFETY: retain the public actor-type union; this query returns only humans.
      type: "human" as (typeof actors.$inferSelect)["type"],
    }));
  }
  /**
   * Rows with their actor and record cells and titles. `columns` is the table's schema; the actor
   * and record cells are read only when a requested column holds them.
   */
  async function hydrate(
    rows: (typeof tableRows.$inferSelect)[],
    columns: TableColumn[],
    columnIds?: string[],
  ) {
    if (!rows.length) return [];
    const requested = columnIds
      ? columns.filter((column) => columnIds.includes(column.id))
      : columns;
    const assignments = !requested.some((column) => column.type === "actor")
      ? []
      : await db
          .select({
            rowId: tableRowActors.rowEntityId,
            columnId: tableRowActors.columnId,
            actorId: tableRowActors.actorEntityId,
          })
          .from(tableRowActors)
          .where(
            and(
              eq(tableRowActors.organizationId, scope.organizationId),
              inArray(
                tableRowActors.rowEntityId,
                rows.map((row) => row.entityId),
              ),
              columnIds ? inArray(tableRowActors.columnId, columnIds) : undefined,
            ),
          )
          .orderBy(tableRowActors.actorEntityId);
    const byRow = new Map<string, Record<string, string[]>>();
    for (const item of assignments) {
      const cells = byRow.get(item.rowId) ?? {};
      (cells[item.columnId] ??= []).push(item.actorId);
      byRow.set(item.rowId, cells);
    }
    const references = !requested.some((column) => column.type === "record")
      ? new Map<string, Record<string, RecordReference[]>>()
      : await readReferences(
          ctx,
          rows.map((row) => row.entityId),
          columnIds,
        );
    const titles = new Map(
      (
        await db
          .select({ entityId: entities.entityId, title: displayTitle() })
          .from(entities)
          .where(
            and(
              eq(entities.organizationId, scope.organizationId),
              inArray(
                entities.entityId,
                rows.map((row) => row.entityId),
              ),
            ),
          )
      ).map((row) => [row.entityId, row.title]),
    );
    return rows.map((row) => ({
      entityId: row.entityId,
      tableEntityId: row.tableEntityId,
      /** The primary cell, or the shared stand-in for an untitled row. */
      title: titles.get(row.entityId) ?? "",
      version: row.version,
      values: {
        ...Object.fromEntries(
          Object.entries(row.values).filter(([id]) => !columnIds || columnIds.includes(id)),
        ),
        ...byRow.get(row.entityId),
        ...references.get(row.entityId),
      } satisfies RowCells,
    }));
  }
  /** The schema of a table the reader can view, without its members. */
  async function structure(tableId: string) {
    await ctx.requireAccess(tableId, "view", { type: "table" });
    const [table] = await db
      .select({ schemaVersion: dataTables.schemaVersion })
      .from(dataTables)
      .where(tableWhere(tableId));
    if (!table) throw new AccessDeniedError();
    return { ...table, columns: await columnsOf(tableId) };
  }
  async function query(input: QueryRows) {
    input = queryRows.parse(input);
    const table = await structure(input.tableId);
    const compiled = compileQuery(table.columns, table.schemaVersion, scope, input);
    const result = await db
      .select({
        row: { ...getTableColumns(tableRows), values: compiled.values },
        sortValue: compiled.sortValue,
      })
      .from(tableRows)
      .where(
        and(
          eq(tableRows.organizationId, scope.organizationId),
          eq(tableRows.tableEntityId, input.tableId),
          ctx.readable(tableRows.entityId, "view", "table_row"),
          compiled.where,
        ),
      )
      .orderBy(...compiled.order)
      .limit(input.limit + 1);
    const page = result.slice(0, input.limit);
    const last = page.at(-1);
    return {
      rows: await hydrate(
        page.map((item) => item.row),
        table.columns,
        input.columnIds,
      ),
      nextCursor:
        result.length > input.limit && last
          ? compiled.cursor(last.row.entityId, last.sortValue)
          : null,
      schemaVersion: table.schemaVersion,
    };
  }
  /** A row of a table, after the caller checked view access to the row. */
  async function readRow(tableId: string, rowId: string) {
    const rows = await db.select().from(tableRows).where(rowWhere(tableId, rowId));
    const [row] = await hydrate(rows, await columnsOf(tableId));
    if (!row) throw new AccessDeniedError();
    return row;
  }
  async function getRow(tableId: string, rowId: string) {
    // View access to a row is view access to its table, its container.
    await ctx.requireAccess(rowId, "view", { type: "table_row" });
    return readRow(tableId, rowId);
  }
  /** A row by its ID alone. Its access container is its table. */
  async function row(rowId: string) {
    const access = await ctx.requireAccess(rowId, "view", { type: "table_row" });
    return readRow(access.entity.accessEntityId, rowId);
  }
  async function share(raw: ShareTable) {
    const input = shareTable.parse(raw);
    return ctx.transaction(async (tx) => {
      const access = await tx.requireStructuralAccess(input.tableId, "owner", { type: "table" });
      const repo = tableOperations(tx);
      const previous = await previousRequest(
        tx,
        "table_access",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return { tableId: previous };
      const before = await containerGrants(tx.db, scope.organizationId, input.tableId);
      await changePermission(tx, access, {
        actorEntityId: input.actorEntityId,
        level: input.level ?? undefined,
      });
      await repo.audit(
        input.tableId,
        input.requestId,
        input.level ? "shared" : "unshared",
        before,
        {
          actorEntityId: input.actorEntityId,
          level: input.level,
        },
      );
      await recordRequest(tx, "table_access", input.requestId, input.tableId);
      return { tableId: input.tableId };
    });
  }
  /** Deletes the table and every row in it for good. Only an owner deletes it. */
  async function remove(tableId: string) {
    return ctx.transaction(async (tx) => {
      await tx.requireStructuralAccess(tableId, "owner", { type: "table" });
      await deleteOwnedContainer(tx, tableId);
      return { tableId };
    });
  }
  /** The activity of a table change with its values. */
  function auditInput(
    tableId: string,
    requestId: string,
    action: TableAuditAction,
    before: TableChange,
    after: TableChange,
    rowId?: string,
  ): ActivityInput {
    return {
      entityId: tableId,
      action,
      relatedEntityId: rowId,
      requestId,
      changes: { before, after },
    };
  }
  /** Records a table change with its values, in the write's transaction. */
  async function audit(
    tableId: string,
    requestId: string,
    action: TableAuditAction,
    before: TableChange,
    after: TableChange,
    rowId?: string,
  ) {
    // The row may be deleted already; it is a child of the table the caller checked.
    const checked: CheckedEntity[] = [{ entityId: tableId, entityType: "table" }];
    if (rowId) checked.push({ entityId: rowId, entityType: "table_row" });
    await recordActivities(
      ctx,
      [auditInput(tableId, requestId, action, before, after, rowId)],
      checked,
    );
  }
  async function create(raw: CreateTable) {
    const input = createTable.parse(raw);
    return ctx.transaction(async (tx) => {
      const repo = tableOperations(tx);
      await requireAppsEnabled(tx, ["tables"]);
      await tx.requireActiveActor();
      const previous = await previousRequest(
        tx,
        "create_table",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      const entity = await tx.createEntity("table", { title: input.name });
      await tx.db.insert(dataTables).values({
        organizationId: scope.organizationId,
        entityId: entity.entityId,
      });
      if (input.columns.length)
        await tx.db.insert(tableColumns).values(
          input.columns.map((definition, position) => ({
            organizationId: scope.organizationId,
            tableEntityId: entity.entityId,
            id: definition.id,
            definition,
            position,
          })),
        );
      const primaryColumnId =
        input.primaryColumnId === undefined
          ? (input.columns.find((column) => column.type === "text")?.id ?? null)
          : input.primaryColumnId;
      primaryColumn(input.columns, primaryColumnId);
      // Set after the columns exist: the primary column references one of them.
      if (primaryColumnId)
        await tx.db.update(dataTables).set({ primaryColumnId }).where(tableWhere(entity.entityId));
      await repo.audit(entity.entityId, input.requestId, "created", null, {
        name: input.name,
        columns: input.columns,
        primaryColumnId,
      });
      await recordRequest(tx, "create_table", input.requestId, entity.entityId);
      return repo.get(entity.entityId);
    });
  }
  /** Claims the table checked in this transaction, and returns its row after the claim. */
  async function claim(
    access: AuthorizedAccess<"edit">,
    expectedSchemaVersion: number,
    countDelta = 0,
  ) {
    const tableId = access.entity.entityId;
    await ctx.claimRoot(access);
    const [table] = await db
      .update(dataTables)
      .set({ rowCount: sql`${dataTables.rowCount} + ${countDelta}` })
      .where(
        and(
          tableWhere(tableId),
          eq(dataTables.schemaVersion, expectedSchemaVersion),
          sql`${dataTables.rowCount} + ${countDelta} BETWEEN 0 AND 10000`,
        ),
      )
      .returning();
    if (!table)
      throw new ConflictError(
        "The table schema changed or its 10,000-row limit was reached. Reload the table before retrying.",
      );
    return table;
  }
  async function update(raw: UpdateTable) {
    const input = updateTable.parse(raw);
    return ctx.transaction(async (tx) => {
      const repo = tableOperations(tx);
      const access = await tx.requireAccess(input.tableId, "edit", { type: "table" });
      const previous = await previousRequest(
        tx,
        "update_table",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      const claimed = await repo.claim(access, input.expectedSchemaVersion);
      const before = await repo.describe(claimed, access);
      const columns = input.columns ?? before.columns;
      const byId = new Map(columns.map((column) => [column.id, column]));
      for (const old of before.columns) {
        const next = byId.get(old.id);
        if (!next || next.type !== old.type)
          throw new ValidationError(
            "Existing columns cannot be removed or change type. Add a new column instead.",
          );
        const oldOptions = old.type === "select" || old.type === "multi_select" ? old.options : [];
        const nextOptions =
          next.type === "select" || next.type === "multi_select" ? next.options : [];
        if (oldOptions.some((option) => !nextOptions.some((item) => item.id === option.id)))
          throw new ValidationError(
            "Existing options cannot be removed. Rename them or add new options.",
          );
        const actorColumns = old.type === "actor" && next.type === "actor";
        if (actorColumns && old.multiple && !next.multiple)
          throw new ValidationError(
            "A multiple-assignee column cannot be narrowed to a single assignee.",
          );
        const recordColumns = old.type === "record" && next.type === "record";
        if (recordColumns && old.multiple && !next.multiple)
          throw new ValidationError(
            "A multiple-record column cannot be narrowed to a single record.",
          );
      }
      const primaryColumnId =
        input.primaryColumnId === undefined ? before.primaryColumnId : input.primaryColumnId;
      const primary = primaryColumn(columns, primaryColumnId);
      const previousPrimary = before.columns.find((column) => column.id === before.primaryColumnId);
      // A select titles rows with its option names, so renaming an option retitles them too.
      const retitle =
        primaryColumnId !== before.primaryColumnId ||
        (primary?.type === "select" && optionNames(primary) !== optionNames(previousPrimary));
      const views = input.views ?? before.views;
      if (new Set(views.map((view) => view.id)).size !== views.length)
        throw new ValidationError("Use each view ID once.");
      for (const view of views)
        compileQuery(columns, before.schemaVersion, scope, {
          tableId: input.tableId,
          filters: view.filters,
          sort: view.sort,
          columnIds: view.visibleColumnIds,
          limit: 50,
        });
      await tx.db
        .update(dataTables)
        .set({
          views,
          schemaVersion: sql`${dataTables.schemaVersion} + 1`,
        })
        .where(tableWhere(input.tableId));
      await tx.updateHeader(input.tableId, { title: input.name ?? before.name });
      if (input.columns && columns.length) {
        await tx.db
          .insert(tableColumns)
          .values(
            columns.map((definition, position) => ({
              organizationId: scope.organizationId,
              tableEntityId: input.tableId,
              id: definition.id,
              position,
              definition,
            })),
          )
          .onConflictDoUpdate({
            target: [tableColumns.organizationId, tableColumns.tableEntityId, tableColumns.id],
            set: {
              definition: sql`excluded.definition`,
              position: sql`excluded.position`,
            },
          });
      }
      if (primaryColumnId !== before.primaryColumnId)
        await tx.db.update(dataTables).set({ primaryColumnId }).where(tableWhere(input.tableId));
      if (retitle) await retitleRows(tx, input.tableId, primary);
      const after = {
        ...before,
        ...claimed,
        name: input.name ?? before.name,
        columns,
        views,
        primaryColumnId,
        schemaVersion: before.schemaVersion + 1,
      };
      await repo.audit(
        input.tableId,
        input.requestId,
        "updated",
        {
          name: before.name,
          columns: before.columns,
          views: before.views,
          primaryColumnId: before.primaryColumnId,
        },
        {
          name: after.name,
          columns: after.columns,
          views: after.views,
          primaryColumnId: after.primaryColumnId,
        },
      );
      await recordRequest(tx, "update_table", input.requestId, input.tableId);
      return after;
    });
  }
  function validateValues(columns: TableColumn[], values: RowValues) {
    const byId = new Map(columns.map((column) => [column.id, column]));
    const normalized: RowValues = {};
    for (const [id, value] of Object.entries(values)) {
      const column = byId.get(id);
      if (!column)
        throw new ValidationError(`Column ${id} is not in this table. Reload its schema.`);
      try {
        normalized[id] = validateCellValue(column, value);
      } catch {
        throw new ValidationError(
          `Invalid value for "${column.name}" (${column.type}). Read the column definition and correct this cell.`,
        );
      }
    }
    return normalized;
  }
  /** Replaces the actor cells that each write sets or clears, for all rows in one set of statements. */
  async function writeActors(tableId: string, columns: TableColumn[], writes: CellWrite[]) {
    const cells = writes.flatMap((write) =>
      columns.flatMap((column) =>
        column.type === "actor" &&
        (Object.hasOwn(write.set, column.id) || write.clear.includes(column.id))
          ? [{ write, rowId: write.rowId, columnId: column.id }]
          : [],
      ),
    );
    if (!cells.length) return;
    const selectedActors = ({ write, columnId }: (typeof cells)[number]) => {
      const value = write.set[columnId];
      return Array.isArray(value) ? value : [];
    };
    const actorIds = cells.flatMap(selectedActors);
    if (actorIds.length) {
      // Only the chosen people are read. The edit access the caller checked covers the table.
      const available = new Set(
        (await workspacePeople(db, scope, [...new Set(actorIds)])).map((person) => person.entityId),
      );
      if (actorIds.some((id) => !available.has(id)))
        throw new ValidationError(
          "An assignee is unavailable in this workspace. Choose an available person; agents cannot be assigned.",
        );
    }
    // A row created in this write has no assignments yet.
    const replaced = cells.filter((cell) => !cell.write.fresh);
    if (replaced.length)
      await db
        .delete(tableRowActors)
        .where(
          and(
            eq(tableRowActors.organizationId, scope.organizationId),
            cellPairs(tableRowActors.rowEntityId, tableRowActors.columnId, replaced),
          ),
        );
    const assignments = cells.flatMap((cell) =>
      selectedActors(cell).map((actorEntityId) => ({
        organizationId: scope.organizationId,
        tableEntityId: tableId,
        rowEntityId: cell.rowId,
        columnId: cell.columnId,
        actorEntityId,
      })),
    );
    if (assignments.length) await db.insert(tableRowActors).values(assignments);
  }
  async function mutationResult(tableId: string, requestId: string) {
    const table = await get(tableId);
    const changes = await db
      .select({ id: entityActivity.relatedEntityId, action: entityActivity.action })
      .from(entityActivity)
      .where(
        and(
          eq(entityActivity.organizationId, scope.organizationId),
          eq(entityActivity.entityId, tableId),
          eq(entityActivity.requestId, requestId),
        ),
      );
    const ids = changes.flatMap((change) =>
      change.id && change.action !== "row_deleted" ? [change.id] : [],
    );
    const rows = ids.length
      ? await db
          .select()
          .from(tableRows)
          .where(
            and(
              eq(tableRows.organizationId, scope.organizationId),
              inArray(tableRows.entityId, ids),
              ctx.readable(tableRows.entityId),
            ),
          )
      : [];
    return {
      tableId,
      schemaVersion: table.schemaVersion,
      rows: await hydrate(rows, table.columns),
      deletedRowIds: changes.flatMap((change) =>
        change.id && change.action === "row_deleted" ? [change.id] : [],
      ),
    };
  }
  async function mutate(raw: MutateRows) {
    const input = mutateRows.parse(raw);
    const changedIds = input.mutations.flatMap((mutation) =>
      mutation.action === "create" ? [] : [mutation.rowId],
    );
    if (new Set(changedIds).size !== changedIds.length)
      throw new ValidationError("Change each row only once in a batch.");
    return ctx.transaction(async (tx) => {
      const repo = tableOperations(tx);
      const parent = await tx.requireAccess(input.tableId, "edit", { type: "table" });
      const previous = await previousRequest(
        tx,
        "mutate_table_rows",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.mutationResult(previous, input.requestId);
      const delta =
        input.mutations.filter((mutation) => mutation.action === "create").length -
        input.mutations.filter((mutation) => mutation.action === "delete").length;
      const claimed = await repo.claim(parent, input.expectedSchemaVersion, delta);
      const table = { ...claimed, columns: await repo.columnsOf(input.tableId) };
      const existing = changedIds.length
        ? await tx.db
            .select()
            .from(tableRows)
            .where(
              and(
                eq(tableRows.organizationId, scope.organizationId),
                eq(tableRows.tableEntityId, input.tableId),
                inArray(tableRows.entityId, changedIds),
                tx.readable(tableRows.entityId, "view", "table_row"),
              ),
            )
        : [];
      const beforeRows = new Map(
        (await repo.hydrate(existing, table.columns)).map((row) => [row.entityId, row]),
      );
      // Actor and record cells are stored as structure, not in the row's values.
      const structuralColumns = new Set(
        table.columns
          .filter((column) => column.type === "actor" || column.type === "record")
          .map((column) => column.id),
      );
      const jsonValues = (values: RowValues) =>
        Object.fromEntries(Object.entries(values).filter(([id]) => !structuralColumns.has(id)));
      const columnIds = new Set(table.columns.map((column) => column.id));
      const primary = table.columns.find((column) => column.id === table.primaryColumnId);
      // Check every mutation in order first, then write each kind of change for all rows at once.
      const creates: { mutation: MutateRows["mutations"][number]; set: RowValues }[] = [];
      const deletes: { rowId: string; expectedVersion: number; before: RowCells }[] = [];
      const updates: {
        rowId: string;
        expectedVersion: number;
        set: RowValues;
        clear: string[];
        before: RowCells;
      }[] = [];
      for (const mutation of input.mutations) {
        if (mutation.action === "create") {
          creates.push({ mutation, set: validateValues(table.columns, mutation.values) });
          continue;
        }
        const before = beforeRows.get(mutation.rowId)?.values;
        if (!before) throw new AccessDeniedError();
        if (mutation.action === "delete") {
          deletes.push({
            rowId: mutation.rowId,
            expectedVersion: mutation.expectedVersion,
            before,
          });
          continue;
        }
        const set = validateValues(table.columns, mutation.set);
        if (mutation.clear.some((id) => !columnIds.has(id) || Object.hasOwn(set, id)))
          throw new ValidationError(
            "Clear only existing columns, and do not also set the same cell.",
          );
        updates.push({
          rowId: mutation.rowId,
          expectedVersion: mutation.expectedVersion,
          set,
          clear: mutation.clear,
          before,
        });
      }
      const conflict = (rowId: string) =>
        new ConflictError(`Row ${rowId} changed. Reload it and compare before retrying.`);
      /** Bumps the version of each row still at its expected version, in one statement. */
      const changeRows = async (
        changes: {
          rowId: string;
          expectedVersion: number;
          patch?: RowValues;
          clear?: string[];
        }[],
      ) => {
        if (!changes.length) return new Map<string, typeof tableRows.$inferSelect>();
        const recordset = JSON.stringify(
          changes.map((change) => ({
            entity_id: change.rowId,
            expected_version: change.expectedVersion,
            patch: change.patch ?? {},
            clear: change.clear ?? [],
          })),
        );
        const changed = await tx.db
          .update(tableRows)
          .set({
            values: sql`(${tableRows.values} || row_change.patch) - row_change.clear`,
            version: sql`${tableRows.version} + 1`,
          })
          .from(
            sql`jsonb_to_recordset(${recordset}::jsonb) AS row_change(entity_id uuid, expected_version integer, patch jsonb, clear text[])`,
          )
          .where(
            and(
              eq(tableRows.organizationId, scope.organizationId),
              eq(tableRows.tableEntityId, input.tableId),
              sql`${tableRows.entityId} = row_change.entity_id`,
              sql`${tableRows.version} = row_change.expected_version`,
            ),
          )
          .returning(getTableColumns(tableRows));
        const byId = new Map(changed.map((row) => [row.entityId, row]));
        const stale = changes.find((change) => !byId.has(change.rowId));
        if (stale) throw conflict(stale.rowId);
        return byId;
      };
      const createdEntities = await tx.createChildEntities(
        "table_row",
        parent,
        creates.map(({ set }) => ({ title: rowTitle(primary, primary && set[primary.id]) })),
      );
      const createdRows = createdEntities.length
        ? await tx.db
            .insert(tableRows)
            .values(
              creates.map(({ set }, index) => ({
                organizationId: scope.organizationId,
                entityId: createdEntities[index]!.entityId,
                tableEntityId: input.tableId,
                values: jsonValues(set),
              })),
            )
            .returning()
        : [];
      const createdById = new Map(createdRows.map((row) => [row.entityId, row]));
      const deletedRowIds = deletes.map((item) => item.rowId);
      await changeRows(deletes);
      if (deletedRowIds.length) {
        await tx.db
          .update(entities)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(entities.organizationId, scope.organizationId),
              inArray(entities.entityId, deletedRowIds),
            ),
          );
        await releaseDeletedRecords(tx, deletedRowIds);
      }
      const updatedById = await changeRows(
        updates.map((item) => ({
          ...item,
          patch: jsonValues(item.set),
          clear: item.clear.filter((id) => !structuralColumns.has(id)),
        })),
      );
      const cellWrites: CellWrite[] = [
        ...creates.map(({ set }, index) => ({
          rowId: createdEntities[index]!.entityId,
          set,
          clear: [],
          fresh: true,
        })),
        ...updates.map(({ rowId, set, clear }) => ({ rowId, set, clear, fresh: false })),
      ];
      await repo.writeActors(input.tableId, table.columns, cellWrites);
      await writeReferences(tx, input.tableId, table.columns, cellWrites);
      if (updates.length) {
        // Marks each updated row as changed, and retitles it when its primary cell changed.
        const titles = updates.map(({ rowId, set, clear }) => ({
          entity_id: rowId,
          title:
            primary && (Object.hasOwn(set, primary.id) || clear.includes(primary.id))
              ? rowTitle(primary, set[primary.id])
              : null,
        }));
        const retitled = new Set(
          titles.flatMap((row) => (row.title === null ? [] : [row.entity_id])),
        );
        const headers = JSON.stringify(titles);
        const touched = await tx.db
          .update(entities)
          .set({
            updatedAt: new Date(),
            title: sql`coalesce(row_header.title, ${entities.title})`,
          })
          .from(
            sql`jsonb_to_recordset(${headers}::jsonb) AS row_header(entity_id uuid, title text)`,
          )
          .where(
            and(
              eq(entities.organizationId, scope.organizationId),
              sql`${entities.entityId} = row_header.entity_id`,
            ),
          )
          .returning({
            entityId: entities.entityId,
            entityType: entities.entityType,
            accessEntityId: entities.accessEntityId,
          });
        // A new title shows wherever the row is named: links, notifications and search. Other
        // cell changes reach readers through the table's rows hint below.
        for (const record of touched)
          if (retitled.has(record.entityId))
            tx.effects.hint(recordHint(scope.organizationId, record, ["detail"]));
      }
      // Kept references can be hidden or no longer live. Read their stored IDs
      // through the same live-reference filter used by getRow.
      const recordColumns = table.columns.filter((column) => column.type === "record");
      const referencesAfter = recordColumns.length
        ? await readReferences(
            tx,
            updates.map((item) => item.rowId),
          )
        : new Map<string, Record<string, RecordReference[]>>();
      const audits = new Map<string, ActivityInput>();
      for (const { rowId, before } of deletes)
        audits.set(
          rowId,
          repo.auditInput(
            input.tableId,
            input.requestId,
            "row_deleted",
            storedValues(before),
            null,
            rowId,
          ),
        );
      for (const { rowId, set, clear, before } of updates) {
        const after = storedValues(before);
        for (const id of clear) delete after[id];
        Object.assign(after, set);
        for (const column of table.columns) {
          if (column.type !== "actor" || !Object.hasOwn(set, column.id)) continue;
          const ids = set[column.id];
          if (Array.isArray(ids) && ids.length) after[column.id] = [...ids].sort();
          else delete after[column.id];
        }
        if (recordColumns.length) {
          for (const column of recordColumns) delete after[column.id];
          Object.assign(after, storedValues(referencesAfter.get(rowId) ?? {}));
        }
        const diff = changedCells(storedValues(before), after);
        audits.set(
          rowId,
          repo.auditInput(
            input.tableId,
            input.requestId,
            "row_updated",
            diff.before,
            diff.after,
            rowId,
          ),
        );
      }
      // Each row's creation and the table's audit, in the order of the mutations, in one write.
      const activities: ActivityInput[] = [];
      const resultRows: (typeof tableRows.$inferSelect)[] = [];
      let created = 0;
      for (const mutation of input.mutations) {
        if (mutation.action === "create") {
          const { set } = creates[created]!;
          const entity = createdEntities[created++]!;
          activities.push(
            { entityId: entity.entityId, action: "created" },
            repo.auditInput(
              input.tableId,
              input.requestId,
              "row_created",
              null,
              set,
              entity.entityId,
            ),
          );
          resultRows.push(createdById.get(entity.entityId)!);
          continue;
        }
        activities.push(audits.get(mutation.rowId)!);
        const updated = updatedById.get(mutation.rowId);
        if (updated) resultRows.push(updated);
      }
      // Row writes change the table's rows, and its row count when rows come or go, not the table
      // itself: readers refresh only the rows. A new row's own hint names only its history.
      const tableAspects: RecordAspect[] =
        creates.length || deletes.length ? ["activity", "rows", "count"] : ["activity", "rows"];
      const createdIds = new Set(createdEntities.map((entity) => entity.entityId));
      // The rows may be deleted already; they are children of the table checked above.
      await recordActivities(
        tx,
        activities,
        [
          { entityId: input.tableId, entityType: "table" },
          ...createdEntities,
          ...[...deletes, ...updates].map(({ rowId }) => ({
            entityId: rowId,
            entityType: "table_row" as const,
          })),
        ],
        (entityId) => {
          // The table's hint is sent once below, with the changed rows.
          if (entityId === input.tableId) return [];
          return createdIds.has(entityId) ? ["activity"] : undefined;
        },
      );
      // When rows only changed, the hint names them (up to the hint's limit), so readers can
      // leave pages that do not show them. Rows that come or go move every page after them.
      const changedRows =
        !creates.length && !deletes.length && updates.length <= realtimeTaskLimit
          ? updates.map((item) => item.rowId)
          : [];
      const tableHint = recordHint(
        scope.organizationId,
        { entityId: input.tableId, entityType: "table" },
        tableAspects,
      );
      if (changedRows.length) tableHint.rowIds = changedRows;
      tx.effects.hint(tableHint);
      for (const [index, { mutation }] of creates.entries())
        if (mutation.action === "create" && mutation.sourceMessageId)
          await recordSource(
            tx,
            { messageId: mutation.sourceMessageId },
            {
              entityId: createdEntities[index]!.entityId,
              entityType: "table_row",
              accessEntityId: input.tableId,
            },
          );
      await tx.touch(input.tableId, []);
      await recordRequest(tx, "mutate_table_rows", input.requestId, input.tableId);
      return {
        tableId: input.tableId,
        schemaVersion: table.schemaVersion,
        rows: await repo.hydrate(resultRows, table.columns),
        deletedRowIds,
      };
    });
  }
  return {
    list,
    get,
    query,
    getRow,
    row,
    availableActors,
    workspaceActors,
    create,
    update,
    mutate,
    share,
    remove,
    audit,
    auditInput,
    claim,
    columnsOf,
    columnsOfTables,
    describe,
    writeActors,
    mutationResult,
    hydrate,
  };
}

export function tablesRepository(ctx: RepositoryContext) {
  const {
    list,
    get,
    query,
    getRow,
    row,
    availableActors,
    workspaceActors,
    create,
    update,
    mutate,
    share,
    remove,
    columnsOfTables,
  } = tableOperations(ctx);
  return {
    list,
    columnsOfTables,
    get,
    query,
    getRow,
    row,
    availableActors,
    workspaceActors,
    create,
    update,
    mutate,
    share,
    delete: remove,
  };
}
