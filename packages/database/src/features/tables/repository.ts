import type { ActivityAction } from "@substrate/contracts/activity";
import type { TableActivityAction } from "@substrate/contracts/tables/activity";
import {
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
import { changePermission } from "../../core/permissions/repository";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext, type PermissionLevel } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivities, type CheckedEntity } from "../activity/activity";
import { entityActivity } from "../activity/schema";
import { recordSource } from "../context/source";
import { releaseDeletedRecords } from "../resources/deleted-records";
import { compileQuery, textArray } from "./query";
import { readReferences, storedValues, writeReferences } from "./references";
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
  async function get(tableId: string) {
    const access = await ctx.requireAccess(tableId, "view", { type: "table" });
    const [table] = await db.select().from(dataTables).where(tableWhere(tableId));
    if (!table) throw new AccessDeniedError();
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
    const members = await db
      .select({ actorEntityId: entityGrants.actorEntityId, level: entityGrants.level })
      .from(entityGrants)
      .where(
        and(
          eq(entityGrants.organizationId, scope.organizationId),
          eq(entityGrants.entityId, tableId),
        ),
      );
    return {
      ...table,
      name: access.entity.title,
      columns: columns.map((column) => column.definition),
      members,
      level: access.level,
    };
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
    const people = await workspacePeople(db, scope).orderBy(actorDisplayName(), actors.entityId);
    return people.map((person) => ({
      ...person,
      // SAFETY: retain the public actor-type union; this query returns only humans.
      type: "human" as (typeof actors.$inferSelect)["type"],
    }));
  }
  async function hydrate(rows: (typeof tableRows.$inferSelect)[], columnIds?: string[]) {
    if (!rows.length) return [];
    const assignments = await db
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
    const references = await readReferences(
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
  async function query(input: QueryRows) {
    input = queryRows.parse(input);
    const table = await get(input.tableId);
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
        input.columnIds,
      ),
      nextCursor:
        result.length > input.limit && last
          ? compiled.cursor(last.row.entityId, last.sortValue)
          : null,
      schemaVersion: table.schemaVersion,
    };
  }
  async function getRow(tableId: string, rowId: string) {
    await get(tableId);
    await ctx.requireAccess(rowId, "view", { type: "table_row" });
    const rows = await db.select().from(tableRows).where(rowWhere(tableId, rowId));
    const [row] = await hydrate(rows);
    if (!row) throw new AccessDeniedError();
    return row;
  }
  async function rowLocation(rowId: string) {
    const access = await ctx.requireAccess(rowId, "view", { type: "table_row" });
    return { tableId: access.entity.accessEntityId };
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
      const before = await repo.get(input.tableId);
      await changePermission(tx, access, {
        actorEntityId: input.actorEntityId,
        level: input.level ?? undefined,
      });
      await repo.audit(
        input.tableId,
        input.requestId,
        input.level ? "shared" : "unshared",
        before.members,
        {
          actorEntityId: input.actorEntityId,
          level: input.level,
        },
      );
      await recordRequest(tx, "table_access", input.requestId, input.tableId);
      return { tableId: input.tableId };
    });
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
      [
        {
          entityId: tableId,
          action,
          relatedEntityId: rowId,
          requestId,
          changes: { before, after },
        },
      ],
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
  async function claim(tableId: string, expectedSchemaVersion: number, countDelta = 0) {
    await ctx.requireStructuralAccess(tableId, "edit", { type: "table" });
    const [table] = await db
      .update(dataTables)
      .set({
        writeVersion: sql`${dataTables.writeVersion} + 1`,
        rowCount: sql`${dataTables.rowCount} + ${countDelta}`,
      })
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
      await tx.requireAccess(input.tableId, "edit", { type: "table" });
      const previous = await previousRequest(
        tx,
        "update_table",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      const claimed = await repo.claim(input.tableId, input.expectedSchemaVersion);
      const before = await repo.get(input.tableId);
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
  async function writeActors(
    tableId: string,
    rowId: string,
    columns: TableColumn[],
    set: RowValues,
    clear: string[],
    loadActors: () => Promise<Set<string>>,
  ) {
    const actorColumns = columns.filter(
      (column) =>
        column.type === "actor" && (Object.hasOwn(set, column.id) || clear.includes(column.id)),
    );
    if (!actorColumns.length) return;
    const selectedActors = (column: TableColumn) => {
      const value = set[column.id];
      return Array.isArray(value) ? value : [];
    };
    const actorIds = actorColumns.flatMap(selectedActors);
    if (actorIds.length) {
      const available = await loadActors();
      if (actorIds.some((id) => !available.has(id)))
        throw new ValidationError(
          "An assignee is unavailable in this workspace. Choose an available person; agents cannot be assigned.",
        );
    }
    await db.delete(tableRowActors).where(
      and(
        eq(tableRowActors.organizationId, scope.organizationId),
        eq(tableRowActors.rowEntityId, rowId),
        inArray(
          tableRowActors.columnId,
          actorColumns.map((column) => column.id),
        ),
      ),
    );
    const assignments = actorColumns.flatMap((column) =>
      selectedActors(column).map((actorEntityId) => ({
        organizationId: scope.organizationId,
        tableEntityId: tableId,
        rowEntityId: rowId,
        columnId: column.id,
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
      rows: await hydrate(rows),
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
      await repo.claim(input.tableId, input.expectedSchemaVersion, delta);
      const table = await repo.get(input.tableId);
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
      const beforeRows = new Map((await repo.hydrate(existing)).map((row) => [row.entityId, row]));
      const resultRows: (typeof tableRows.$inferSelect)[] = [];
      const deletedRowIds: string[] = [];
      let available: Promise<Set<string>> | undefined;
      const loadActors = () =>
        (available ??= repo
          .availableActors(input.tableId)
          .then((actors) => new Set(actors.map((actor) => actor.entityId))));
      // Actor and record cells are stored as structure, not in the row's values.
      const structuralColumns = new Set(
        table.columns
          .filter((column) => column.type === "actor" || column.type === "record")
          .map((column) => column.id),
      );
      const columnIds = new Set(table.columns.map((column) => column.id));
      const primary = table.columns.find((column) => column.id === table.primaryColumnId);
      for (const mutation of input.mutations) {
        if (mutation.action === "create") {
          const set = validateValues(table.columns, mutation.values);
          const entity = await tx.createChildEntity("table_row", parent, {
            title: rowTitle(primary, primary && set[primary.id]),
          });
          const [created] = await tx.db
            .insert(tableRows)
            .values({
              organizationId: scope.organizationId,
              entityId: entity.entityId,
              tableEntityId: input.tableId,
              values: Object.fromEntries(
                Object.entries(set).filter(([id]) => !structuralColumns.has(id)),
              ),
            })
            .returning();
          resultRows.push(created!);
          await repo.writeActors(
            input.tableId,
            entity.entityId,
            table.columns,
            set,
            [],
            loadActors,
          );
          await writeReferences(tx, input.tableId, entity.entityId, table.columns, set, []);
          await recordActivities(tx, [{ entityId: entity.entityId, action: "created" }], [entity]);
          if (mutation.sourceMessageId)
            await recordSource(
              tx,
              { messageId: mutation.sourceMessageId },
              { entityId: entity.entityId, entityType: "table_row", accessEntityId: input.tableId },
            );
          await repo.audit(
            input.tableId,
            input.requestId,
            "row_created",
            null,
            set,
            entity.entityId,
          );
          continue;
        }
        const before = beforeRows.get(mutation.rowId);
        if (!before) throw new AccessDeniedError();
        if (mutation.action === "delete") {
          const [deleted] = await tx.db
            .update(tableRows)
            .set({ version: sql`${tableRows.version} + 1` })
            .where(
              and(
                rowWhere(input.tableId, mutation.rowId),
                eq(tableRows.version, mutation.expectedVersion),
              ),
            )
            .returning();
          if (!deleted)
            throw new ConflictError(
              `Row ${mutation.rowId} changed. Reload it and compare before retrying.`,
            );
          await tx.db
            .update(entities)
            .set({ deletedAt: new Date(), updatedAt: new Date() })
            .where(
              and(
                eq(entities.organizationId, scope.organizationId),
                eq(entities.entityId, mutation.rowId),
              ),
            );
          await releaseDeletedRecords(tx, [mutation.rowId]);
          deletedRowIds.push(mutation.rowId);
          await repo.audit(
            input.tableId,
            input.requestId,
            "row_deleted",
            storedValues(before.values),
            null,
            mutation.rowId,
          );
          continue;
        }
        const set = validateValues(table.columns, mutation.set);
        if (mutation.clear.some((id) => !columnIds.has(id) || Object.hasOwn(set, id)))
          throw new ValidationError(
            "Clear only existing columns, and do not also set the same cell.",
          );
        const jsonSet = Object.fromEntries(
          Object.entries(set).filter(([id]) => !structuralColumns.has(id)),
        );
        const jsonClear = mutation.clear.filter((id) => !structuralColumns.has(id));
        const [updated] = await tx.db
          .update(tableRows)
          .set({
            values: sql`(${tableRows.values} || ${JSON.stringify(jsonSet)}::jsonb) - ${textArray(jsonClear)}`,
            version: sql`${tableRows.version} + 1`,
          })
          .where(
            and(
              rowWhere(input.tableId, mutation.rowId),
              eq(tableRows.version, mutation.expectedVersion),
            ),
          )
          .returning();
        if (!updated)
          throw new ConflictError(
            `Row ${mutation.rowId} changed. Reload it and compare before retrying.`,
          );
        await repo.writeActors(
          input.tableId,
          mutation.rowId,
          table.columns,
          set,
          mutation.clear,
          loadActors,
        );
        await writeReferences(
          tx,
          input.tableId,
          mutation.rowId,
          table.columns,
          set,
          mutation.clear,
        );
        const titleChanged =
          primary && (Object.hasOwn(set, primary.id) || mutation.clear.includes(primary.id));
        await tx.updateHeader(mutation.rowId, {
          title: titleChanged ? rowTitle(primary, set[primary.id]) : undefined,
        });
        resultRows.push(updated);
        const after = storedValues(before.values);
        for (const id of mutation.clear) delete after[id];
        Object.assign(after, set);
        for (const column of table.columns) {
          if (column.type !== "actor" || !Object.hasOwn(set, column.id)) continue;
          const ids = set[column.id];
          if (Array.isArray(ids) && ids.length) after[column.id] = [...ids].sort();
          else delete after[column.id];
        }
        // Kept references can be hidden or no longer live. Read their stored IDs
        // through the same live-reference filter used by getRow.
        const recordColumns = table.columns.filter((column) => column.type === "record");
        if (recordColumns.length) {
          for (const column of recordColumns) delete after[column.id];
          const references = await readReferences(tx, [mutation.rowId]);
          Object.assign(after, storedValues(references.get(mutation.rowId) ?? {}));
        }
        await repo.audit(
          input.tableId,
          input.requestId,
          "row_updated",
          storedValues(before.values),
          after,
          mutation.rowId,
        );
      }
      await tx.touch(input.tableId);
      await recordRequest(tx, "mutate_table_rows", input.requestId, input.tableId);
      return {
        tableId: input.tableId,
        schemaVersion: table.schemaVersion,
        rows: await repo.hydrate(resultRows),
        deletedRowIds,
      };
    });
  }
  return {
    list,
    get,
    query,
    getRow,
    rowLocation,
    availableActors,
    create,
    update,
    mutate,
    share,
    audit,
    claim,
    writeActors,
    mutationResult,
    hydrate,
  };
}

export function tablesRepository(ctx: RepositoryContext) {
  const { list, get, query, getRow, rowLocation, availableActors, create, update, mutate, share } =
    tableOperations(ctx);
  return {
    list,
    get,
    query,
    getRow,
    rowLocation,
    availableActors,
    create,
    update,
    mutate,
    share,
  };
}
