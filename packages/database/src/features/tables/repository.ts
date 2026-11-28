import {
  createTable,
  updateTable,
  mutateRows,
  queryRows,
  shareTable,
  validateCellValue,
  type RowValues,
  type TableColumn,
  type TableView,
  type CreateTable,
  type UpdateTable,
  type MutateRows,
  type QueryRows,
  type ShareTable,
} from "@substrate/contracts/tables/input";

import { activeActorCondition, visibleActorCondition } from "../../core/actors/access";
import { actorDisplayName } from "../../core/actors/display-name";
import { actors } from "../../core/actors/schema";
import { requireAppsEnabled } from "../../core/apps/access";
import { entities } from "../../core/entities/schema";
import { changePermission } from "../../core/permissions/repository";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext, type PermissionLevel } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { messageEntityReferences } from "../context/schema";
import { requireMessage } from "../messaging/access";
import { referenceChangeHints } from "../realtime/routing";
import { compileQuery, textArray } from "./query";
import { dataTables, tableActivity, tableColumns, tableRowActors, tableRows } from "./schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

type TableChange =
  | RowValues
  | { name: string; columns: TableColumn[]; views?: TableView[] }
  | { actorEntityId: string; level: PermissionLevel | null }
  | { actorEntityId: string; level: PermissionLevel }[]
  | null;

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
        name: dataTables.name,
        rowCount: dataTables.rowCount,
        schemaVersion: dataTables.schemaVersion,
      })
      .from(dataTables)
      .where(
        and(
          eq(dataTables.organizationId, scope.organizationId),
          ctx.readable(dataTables.entityId, "view", "table"),
        ),
      )
      .orderBy(dataTables.name, dataTables.entityId);
  }
  async function availableActors(tableId: string) {
    await ctx.requireAccess(tableId, "view", { type: "table" });
    return db
      .select({ entityId: actors.entityId, name: actorDisplayName(), type: actors.type })
      .from(actors)
      .innerJoin(
        entities,
        and(
          eq(entities.organizationId, actors.organizationId),
          eq(entities.entityId, actors.entityId),
        ),
      )
      .where(
        and(
          eq(actors.organizationId, scope.organizationId),
          activeActorCondition(),
          visibleActorCondition(scope),
          isNull(entities.deletedAt),
        ),
      )
      .orderBy(actorDisplayName(), actors.entityId);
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
    return rows.map((row) => ({
      entityId: row.entityId,
      tableEntityId: row.tableEntityId,
      version: row.version,
      values: {
        ...Object.fromEntries(
          Object.entries(row.values).filter(([id]) => !columnIds || columnIds.includes(id)),
        ),
        ...byRow.get(row.entityId),
      } satisfies RowValues,
    }));
  }
  async function query(input: QueryRows) {
    input = queryRows.parse(input);
    const table = await get(input.tableId);
    const compiled = compileQuery(table.columns, table.schemaVersion, scope, input);
    const result = await db
      .select({ row: tableRows, sortValue: compiled.sortValue })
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
  async function activity(tableId: string, after?: string) {
    await get(tableId);
    return db
      .select()
      .from(tableActivity)
      .where(
        and(
          eq(tableActivity.organizationId, scope.organizationId),
          eq(tableActivity.tableEntityId, tableId),
          after ? sql`${tableActivity.id} > ${after}::uuid` : undefined,
        ),
      )
      .orderBy(tableActivity.id)
      .limit(50);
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
      await repo.audit(input.tableId, input.requestId, "share_table", before.members, {
        actorEntityId: input.actorEntityId,
        level: input.level,
      });
      await recordRequest(tx, "table_access", input.requestId, input.tableId);
      return { tableId: input.tableId };
    });
  }
  async function audit(
    tableId: string,
    requestId: string,
    action: typeof tableActivity.$inferInsert.action,
    before: TableChange,
    after: TableChange,
    rowId?: string,
  ) {
    await db.insert(tableActivity).values({
      organizationId: scope.organizationId,
      tableEntityId: tableId,
      rowEntityId: rowId,
      actorEntityId: scope.actorEntityId,
      requestId,
      action,
      changes: { before, after },
    });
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
      const entity = await tx.createEntity("table");
      await tx.db.insert(dataTables).values({
        organizationId: scope.organizationId,
        entityId: entity.entityId,
        name: input.name,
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
      await repo.audit(entity.entityId, input.requestId, "create_table", null, {
        name: input.name,
        columns: input.columns,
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
      await repo.claim(input.tableId, input.expectedSchemaVersion);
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
      }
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
          name: input.name ?? before.name,
          views,
          schemaVersion: sql`${dataTables.schemaVersion} + 1`,
        })
        .where(tableWhere(input.tableId));
      if (input.columns) {
        for (const [position, definition] of columns.entries()) {
          await tx.db
            .insert(tableColumns)
            .values({
              organizationId: scope.organizationId,
              tableEntityId: input.tableId,
              id: definition.id,
              position,
              definition,
            })
            .onConflictDoUpdate({
              target: [tableColumns.organizationId, tableColumns.tableEntityId, tableColumns.id],
              set: { definition, position },
            });
        }
      }
      await tx.touch(input.tableId);
      const after = await repo.get(input.tableId);
      await repo.audit(
        input.tableId,
        input.requestId,
        "update_table",
        { name: before.name, columns: before.columns, views: before.views },
        { name: after.name, columns: after.columns, views: after.views },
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
      const available = new Set((await availableActors(tableId)).map((actor) => actor.entityId));
      if (actorIds.some((id) => !available.has(id)))
        throw new ValidationError(
          "An assignee is unavailable in this workspace. Choose an available person or agent.",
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
      .select({ id: tableActivity.rowEntityId, action: tableActivity.action })
      .from(tableActivity)
      .where(
        and(
          eq(tableActivity.organizationId, scope.organizationId),
          eq(tableActivity.tableEntityId, tableId),
          eq(tableActivity.requestId, requestId),
        ),
      );
    const ids = changes.flatMap((change) =>
      change.id && change.action !== "delete_row" ? [change.id] : [],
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
        change.id && change.action === "delete_row" ? [change.id] : [],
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
      await tx.requireAccess(input.tableId, "edit", { type: "table" });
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
      const actorColumns = new Set(
        table.columns.filter((column) => column.type === "actor").map((column) => column.id),
      );
      const columnIds = new Set(table.columns.map((column) => column.id));
      for (const mutation of input.mutations) {
        if (mutation.action === "create") {
          const set = validateValues(table.columns, mutation.values);
          const parent = await tx.requireAccess(input.tableId, "edit", { type: "table" });
          const entity = await tx.createChildEntity("table_row", parent);
          await tx.db.insert(tableRows).values({
            organizationId: scope.organizationId,
            entityId: entity.entityId,
            tableEntityId: input.tableId,
            values: Object.fromEntries(Object.entries(set).filter(([id]) => !actorColumns.has(id))),
          });
          await repo.writeActors(input.tableId, entity.entityId, table.columns, set, []);
          if (mutation.sourceMessageId) {
            if (!tx.scope.userId) throw new AccessDeniedError();
            const { conversation, message } = await requireMessage(
              tx.db,
              {
                organizationId: scope.organizationId,
                userId: tx.scope.userId,
                actorEntityId: scope.actorEntityId,
              },
              mutation.sourceMessageId,
            );
            if (message.deletedAt || conversation.organizationId !== scope.organizationId)
              throw new AccessDeniedError();
            await tx.db.insert(messageEntityReferences).values({
              organizationId: scope.organizationId,
              conversationId: conversation.id,
              messageId: message.id,
              entityId: entity.entityId,
              entityType: "table_row",
              purpose: "source",
              createdByActorEntityId: scope.actorEntityId,
            });
            for (const hint of referenceChangeHints(
              scope.organizationId,
              [
                {
                  entityId: entity.entityId,
                  entityType: "table_row",
                  accessEntityId: input.tableId,
                },
              ],
              { id: message.id, conversationId: conversation.id },
            ))
              tx.effects.hint(hint);
          }
          await repo.audit(
            input.tableId,
            input.requestId,
            "create_row",
            null,
            set,
            entity.entityId,
          );
          continue;
        }
        const before = await repo.getRow(input.tableId, mutation.rowId);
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
          await repo.audit(
            input.tableId,
            input.requestId,
            "delete_row",
            before.values,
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
          Object.entries(set).filter(([id]) => !actorColumns.has(id)),
        );
        const jsonClear = mutation.clear.filter((id) => !actorColumns.has(id));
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
        await repo.writeActors(input.tableId, mutation.rowId, table.columns, set, mutation.clear);
        await tx.touch(mutation.rowId);
        const after = await repo.getRow(input.tableId, mutation.rowId);
        await repo.audit(
          input.tableId,
          input.requestId,
          "update_row",
          before.values,
          after.values,
          mutation.rowId,
        );
      }
      await tx.touch(input.tableId);
      await recordRequest(tx, "mutate_table_rows", input.requestId, input.tableId);
      return repo.mutationResult(input.tableId, input.requestId);
    });
  }
  return {
    list,
    get,
    query,
    getRow,
    rowLocation,
    availableActors,
    activity,
    create,
    update,
    mutate,
    share,
    audit,
    claim,
    writeActors,
    mutationResult,
  };
}

export function tablesRepository(ctx: RepositoryContext) {
  const {
    list,
    get,
    query,
    getRow,
    rowLocation,
    availableActors,
    activity,
    create,
    update,
    mutate,
    share,
  } = tableOperations(ctx);
  return {
    list,
    get,
    query,
    getRow,
    rowLocation,
    availableActors,
    activity,
    create,
    update,
    mutate,
    share,
  };
}
