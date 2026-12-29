import type { ActivityAction, ActivityInput } from "@substrate/contracts/activity";
import { realtimeTaskLimit, recordHint, type RecordAspect } from "@substrate/contracts/realtime";
import type { TableActivityAction } from "@substrate/contracts/tables/activity";
import { validateTableAutomation as validateDefinitions } from "@substrate/contracts/tables/automation";
import {
  type RecordReference,
  queryRows,
  type RowCells,
  type RowValues,
  type TableColumn,
  type TableView,
  type CreateTable,
  type UpdateTable,
  type QueryRows,
  type ShareTable,
} from "@substrate/contracts/tables/input";

import { actorDisplayName } from "../../core/actors/display-name";
import { workspacePeople } from "../../core/actors/people";
import { actors } from "../../core/actors/schema";
import { requireAppsEnabled } from "../../core/apps/access";
import { requireOpenAccess } from "../../core/entities/archive";
import { displayTitle, displayTitleOf, headerAlias, headerOn } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import { objectTitle } from "../../core/objects";
import { optionNames, primaryColumn } from "../../core/objects/dynamic/titles";
import {
  changedCells,
  validateColumnChanges,
  validateValues,
} from "../../core/objects/dynamic/values";
import { withWorkspaceDdlTimeouts } from "../../core/objects/storage/migrations/apply";
import { containerGrants } from "../../core/permissions/repository";
import {
  RepositoryContext,
  type AuthorizedAccess,
  type PermissionLevel,
} from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivities, type CheckedEntity } from "../activity/activity";
import { entityActivity } from "../activity/schema";
import { recordSources } from "../context/source";
import { objectVariantRecords } from "../objects/variants/schema";
import { changeResourceAccess } from "../resources/access-changes";
import { deleteOwnedContainer, releaseDeletedRecords } from "../resources/deleted-records";
import { planCellWrites, validateCellWrites, type CellWrite } from "./cell-writes";
import { deleteTableDefinition } from "./deletion";
import { listTablePage, listTables } from "./list";
import { hydrateLookups, validateLookups } from "./lookups";
import { compileQuery, resolveDefinition } from "./query/query";
import { validateReferenceColumnChanges } from "./reference-definitions";
import {
  cellPairs,
  readReferences,
  storedValues,
  writeReferenceNotes,
  writeReferences,
} from "./references";
import { dataTables, tableColumns, tableRowActors, tableRows } from "./schema";
import { insertScalarRows, replaceScalarRows, scalarColumns, tableStorage } from "./storage/rows";
import { retitleRows } from "./titles";
import {
  parseVariantRows,
  tableVariantBatch,
  tableVariantCatalog,
  validateVariantColumns,
  type VariantRowsWrite,
} from "./variants";
import { and, asc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";

type TableChange =
  | RowValues
  | ({
      name: string;
      columns: TableColumn[];
      views?: TableView[];
      primaryColumnId: string | null;
    } & TableMetadata)
  | null;

type TableMetadata = Pick<
  typeof dataTables.$inferSelect,
  "description" | "aliases" | "terms" | "rules" | "actions"
>;
function tableMetadata(input: Partial<TableMetadata>): TableMetadata {
  return {
    description: input.description ?? "",
    aliases: input.aliases ?? [],
    terms: input.terms ?? [],
    rules: input.rules ?? [],
    actions: input.actions ?? [],
  };
}

function validateTableAutomation(input: Parameters<typeof validateDefinitions>[0]) {
  try {
    validateDefinitions(input);
  } catch (error) {
    if (error instanceof Error) throw new ValidationError(error.message);
    throw error;
  }
}

const tableHeader = headerAlias("table_header");
function columnRows(organizationId: string, tableEntityId: string, columns: TableColumn[]) {
  return columns.map((definition, position) => ({
    organizationId,
    tableEntityId,
    id: definition.id,
    definition,
    position,
    referenceTargetTableId:
      definition.type === "record" ? (definition.targetTableId ?? null) : null,
  }));
}
type TableAuditAction = Extract<ActivityAction, "created" | "updated" | TableActivityAction>;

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
  async function catalogOf(tableId: string) {
    const columns = await db
      .select({
        definition: tableColumns.definition,
        referenceTargetTableId: tableColumns.referenceTargetTableId,
      })
      .from(tableColumns)
      .where(
        and(
          eq(tableColumns.organizationId, scope.organizationId),
          eq(tableColumns.tableEntityId, tableId),
        ),
      )
      .orderBy(asc(tableColumns.position));
    return {
      columns: columns.map((column) => column.definition),
      referenceTargets: new Map(
        columns.map((column) => [column.definition.id, column.referenceTargetTableId]),
      ),
    };
  }
  async function columnsOf(tableId: string) {
    return (await catalogOf(tableId)).columns;
  }
  /** The columns of each readable table, in one statement. */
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
          ctx.readable(tableColumns.tableEntityId, "view", "table"),
        ),
      )
      .orderBy(asc(tableColumns.position));
    for (const column of columns) byTable.get(column.tableId)?.push(column.definition);
    return byTable;
  }
  /** The table as `get` returns it, from a row and access this transaction already read. */
  async function describe(
    table: typeof dataTables.$inferSelect,
    access: { entity: { title: string; archivedAt: Date | null }; level: PermissionLevel },
    catalog?: Awaited<ReturnType<typeof catalogOf>>,
  ) {
    const [{ columns, referenceTargets }, members] = await Promise.all([
      catalog ?? catalogOf(table.entityId),
      containerGrants(db, scope.organizationId, table.entityId),
    ]);
    resolveDefinition(
      columns,
      table.schemaVersion,
      scope,
      table.entityId,
      table.primaryColumnId,
      referenceTargets,
    );
    return {
      entityId: table.entityId,
      organizationId: table.organizationId,
      entityType: table.entityType,
      schemaVersion: table.schemaVersion,
      rowCount: table.rowCount,
      views: table.views,
      ...tableMetadata(table),
      primaryColumnId: table.primaryColumnId,
      name: access.entity.title,
      archived: !!access.entity.archivedAt,
      columns,
      members,
      level: access.level,
    };
  }
  async function getForAccess(access: AuthorizedAccess<"view">) {
    if (access.entity.entityType !== "table") throw new AccessDeniedError();
    const tableId = access.entity.entityId;
    const [table] = await db.select().from(dataTables).where(tableWhere(tableId));
    if (!table) throw new AccessDeniedError();
    return describe(table, access);
  }
  async function get(tableId: string) {
    return getForAccess(await ctx.requireAccess(tableId, "view", { type: "table" }));
  }
  async function list() {
    return listTables(ctx);
  }
  async function relationships() {
    await requireAppsEnabled(ctx, ["tables"]);
    const rows = await db
      .select({
        entityId: dataTables.entityId,
        name: tableHeader.title,
        description: dataTables.description,
        column: tableColumns.definition,
      })
      .from(dataTables)
      .innerJoin(tableHeader, headerOn(tableHeader, dataTables))
      .leftJoin(
        tableColumns,
        and(
          eq(tableColumns.organizationId, dataTables.organizationId),
          eq(tableColumns.tableEntityId, dataTables.entityId),
          sql`${tableColumns.definition}->>'type' = 'record'`,
          sql`${tableColumns.definition}->>'retired' is distinct from 'true'`,
        ),
      )
      .where(
        and(
          eq(dataTables.organizationId, scope.organizationId),
          ctx.readable(dataTables.entityId, "view", "table"),
        ),
      )
      .orderBy(tableHeader.title, dataTables.entityId, tableColumns.position);
    const visible = new Set(rows.map((row) => row.entityId));
    const result = new Map<
      string,
      { entityId: string; name: string; description: string; columns: TableColumn[] }
    >();
    for (const { column, ...table } of rows) {
      const item = result.get(table.entityId) ?? { ...table, columns: [] };
      if (column?.type === "record" && (!column.targetTableId || visible.has(column.targetTableId)))
        item.columns.push(column);
      result.set(table.entityId, item);
    }
    return [...result.values()];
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
    rows: (Omit<typeof tableRows.$inferSelect, "values"> & { values: RowValues })[],
    columns: TableColumn[],
    columnIds?: string[],
    preloadedTitles?: ReadonlyMap<string, string>,
  ) {
    if (!rows.length) return [];
    const selected = columnIds ? new Set(columnIds) : undefined;
    const requested = selected ? columns.filter((column) => selected.has(column.id)) : columns;
    const lookups = requested.some((column) => column.type === "lookup");
    const rowIds = rows.map((row) => row.entityId);
    const [assignments, references, titleRows] = await Promise.all([
      !requested.some((column) => column.type === "actor")
        ? Promise.resolve([])
        : db
            .select({
              rowId: tableRowActors.rowEntityId,
              columnId: tableRowActors.columnId,
              actorId: tableRowActors.actorEntityId,
            })
            .from(tableRowActors)
            .where(
              and(
                eq(tableRowActors.organizationId, scope.organizationId),
                inArray(tableRowActors.rowEntityId, rowIds),
                columnIds ? inArray(tableRowActors.columnId, columnIds) : undefined,
              ),
            )
            .orderBy(tableRowActors.actorEntityId),
      !lookups && !requested.some((column) => column.type === "record")
        ? Promise.resolve(new Map<string, Record<string, RecordReference[]>>())
        : readReferences(ctx, rowIds, lookups ? undefined : columnIds),
      preloadedTitles
        ? Promise.resolve(null)
        : db
            .select({ entityId: entities.entityId, title: displayTitle() })
            .from(entities)
            .where(
              and(
                eq(entities.organizationId, scope.organizationId),
                inArray(entities.entityId, rowIds),
              ),
            ),
    ]);
    const byRow = new Map<string, Record<string, string[]>>();
    for (const item of assignments) {
      const cells = byRow.get(item.rowId) ?? {};
      (cells[item.columnId] ??= []).push(item.actorId);
      byRow.set(item.rowId, cells);
    }
    const titles = preloadedTitles ?? new Map(titleRows!.map((row) => [row.entityId, row.title]));
    const hydrated = rows.map((row) => ({
      entityId: row.entityId,
      tableEntityId: row.tableEntityId,
      /** The primary cell, or the shared stand-in for an untitled row. */
      title: titles.get(row.entityId) ?? "",
      version: row.version,
      values: {
        ...Object.fromEntries(
          Object.entries(row.values).filter(([id]) => !selected || selected.has(id)),
        ),
        ...byRow.get(row.entityId),
        ...references.get(row.entityId),
      } satisfies RowCells,
    }));
    if (lookups) await hydrateLookups(ctx, rows[0]!.tableEntityId, columns, hydrated);
    if (selected)
      for (const row of hydrated)
        for (const id of Object.keys(row.values)) if (!selected.has(id)) delete row.values[id];
    return hydrated;
  }
  /** The schema of a table the reader can view, without its members. */
  async function structure(tableId: string) {
    await ctx.requireAccess(tableId, "view", { type: "table" });
    const [[table], catalog] = await Promise.all([
      db
        .select({ schemaVersion: dataTables.schemaVersion, rules: dataTables.rules })
        .from(dataTables)
        .where(tableWhere(tableId)),
      catalogOf(tableId),
    ]);
    if (!table) throw new AccessDeniedError();
    return { ...table, ...catalog };
  }
  async function query(input: QueryRows) {
    const table = await structure(input.tableId);
    if (input.ruleId) {
      const rule = table.rules.find((rule) => rule.id === input.ruleId);
      if (!rule) throw new ValidationError("Rule is not in this table. Reload its rules.");
      input = { ...input, filters: [...rule.filters, ...input.filters] };
    }
    const compiled = compileQuery(
      table.columns,
      table.schemaVersion,
      scope,
      input,
      table.referenceTargets,
    );
    const storage = tableStorage(scope.organizationId, input.tableId);
    // Every row's access_entity_id is table_entity_id (enforced by composite FK), so one
    // InitPlan table readability check + live row entity join replaces per-row readable() checks
    // and enables index-ordered keyset pagination on table_rows_organization_table_entity_unique.
    const result = await db
      .select({
        row: { ...getTableColumns(tableRows), values: compiled.values },
        title: displayTitle(),
        sortValue: compiled.sortValue,
      })
      .from(tableRows)
      .innerJoin(storage.table, storage.on(tableRows.entityId))
      .innerJoin(
        entities,
        and(
          eq(entities.organizationId, tableRows.organizationId),
          eq(entities.entityId, tableRows.entityId),
          isNull(entities.deletedAt),
        ),
      )
      .where(
        and(
          eq(tableRows.organizationId, scope.organizationId),
          eq(tableRows.tableEntityId, input.tableId),
          ctx.readable(sql`${input.tableId}::uuid`, "view", "table"),
          compiled.where,
        ),
      )
      .orderBy(...compiled.order)
      .limit(input.limit + 1);
    const page = result.slice(0, input.limit);
    const last = page.at(-1);
    const preloadedTitles = new Map(page.map((item) => [item.row.entityId, item.title]));
    return {
      rows: await hydrate(
        page.map((item) => item.row),
        table.columns,
        input.columnIds,
        preloadedTitles,
      ),
      nextCursor:
        result.length > input.limit && last
          ? compiled.cursor(last.row.entityId, last.sortValue)
          : null,
      schemaVersion: table.schemaVersion,
    };
  }
  /** Both row entry points use the row's checked access container and header. */
  async function readRow(rowId: string, expectedTableId?: string) {
    const access = await ctx.requireAccess(rowId, "view", { type: "table_row" });
    const tableId = access.entity.accessEntityId;
    if (expectedTableId !== undefined && expectedTableId !== tableId) throw new AccessDeniedError();
    const { columns, referenceTargets } = await catalogOf(tableId);
    const storage = tableStorage(scope.organizationId, tableId);
    const [stored] = await db
      .select({
        row: { ...getTableColumns(tableRows), values: storage.values(columns) },
        schemaVersion: dataTables.schemaVersion,
        primaryColumnId: dataTables.primaryColumnId,
      })
      .from(tableRows)
      .innerJoin(storage.table, storage.on(tableRows.entityId))
      .innerJoin(
        dataTables,
        and(
          eq(dataTables.organizationId, tableRows.organizationId),
          eq(dataTables.entityId, tableRows.tableEntityId),
        ),
      )
      .where(rowWhere(tableId, rowId));
    if (!stored) throw new AccessDeniedError();
    resolveDefinition(
      columns,
      stored.schemaVersion,
      scope,
      tableId,
      stored.primaryColumnId,
      referenceTargets,
    );
    const [row] = await hydrate(
      [stored.row],
      columns,
      undefined,
      new Map([[rowId, displayTitleOf(access.entity)]]),
    );
    return row!;
  }
  async function getRow(tableId: string, rowId: string) {
    return readRow(rowId, tableId);
  }
  /** Checks row membership without loading cells, references, lookups or the table catalog. */
  async function requireRows(tableId: string, rowIds: string[]) {
    const ids = [...new Set(rowIds)];
    const accesses = await ctx.requireAccessAll(ids, "view", { type: "table_row" });
    if (accesses.some(({ entity }) => entity.accessEntityId !== tableId))
      throw new AccessDeniedError();
    if (!ids.length) return;
    const rows = await db
      .select({ entityId: tableRows.entityId })
      .from(tableRows)
      .where(
        and(
          eq(tableRows.organizationId, scope.organizationId),
          eq(tableRows.tableEntityId, tableId),
          inArray(tableRows.entityId, ids),
        ),
      );
    if (rows.length !== ids.length) throw new AccessDeniedError();
  }
  /** A row by its ID alone. Its access container is its table. */
  async function row(rowId: string) {
    return readRow(rowId);
  }
  async function share(input: ShareTable) {
    return ctx.transaction(async (tx) => {
      const access = await tx.requireStructuralAccess(input.tableId, "owner", { type: "table" });
      const previous = await previousRequest(
        tx,
        "table_access",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return { tableId: previous };
      await changeResourceAccess(tx, access, {
        actorEntityId: input.actorEntityId,
        level: input.level ?? undefined,
      });
      await recordRequest(tx, "table_access", input.requestId, input.tableId);
      return { tableId: input.tableId };
    });
  }
  /** Deletes the table and every row in it for good. Only an owner deletes it. */
  async function remove(tableId: string) {
    return ctx.transaction(async (tx) => {
      await tx.requireStructuralAccess(tableId, "owner", { type: "table" });
      await deleteOwnedContainer(tx, tableId);
      await deleteTableDefinition(tx.db, scope.organizationId, tableId);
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
  async function create(
    input: CreateTable,
    returning: "ids",
  ): Promise<{ entityId: string; schemaVersion: number }>;
  async function create(input: CreateTable): Promise<Awaited<ReturnType<typeof get>>>;
  async function create(input: CreateTable, returning?: "ids") {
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
      if (previous) {
        const detail = await repo.get(previous);
        return returning === "ids"
          ? { entityId: detail.entityId, schemaVersion: detail.schemaVersion }
          : detail;
      }
      const metadata = tableMetadata(input);
      validateTableAutomation({
        columns: input.columns,
        rules: metadata.rules,
        actions: metadata.actions,
      });
      const primaryColumnId =
        input.primaryColumnId === undefined
          ? (input.columns.find((column) => column.type === "text" && !column.retired)?.id ?? null)
          : input.primaryColumnId;
      if (input.columns.find((column) => column.id === primaryColumnId)?.retired)
        throw new ValidationError("The primary column cannot be retired. Choose another first.");
      const entity = await tx.createEntity("table", { title: input.name });
      // Compile before writing the catalog. An invalid definition also rolls back its header.
      resolveDefinition(input.columns, 1, scope, entity.entityId, primaryColumnId);
      await tx.db.insert(dataTables).values({
        organizationId: scope.organizationId,
        entityId: entity.entityId,
        ...metadata,
      });
      if (input.columns.length)
        await tx.db
          .insert(tableColumns)
          .values(columnRows(scope.organizationId, entity.entityId, input.columns));
      await validateReferenceColumnChanges(tx, entity.entityId, [], input.columns);
      await validateLookups(tx, entity.entityId, input.columns);
      // Set after the columns exist: the primary column references one of them.
      if (primaryColumnId)
        await tx.db.update(dataTables).set({ primaryColumnId }).where(tableWhere(entity.entityId));
      await repo.audit(entity.entityId, input.requestId, "created", null, {
        name: input.name,
        columns: input.columns,
        ...metadata,
        primaryColumnId,
      });
      await recordRequest(tx, "create_table", input.requestId, entity.entityId);
      return returning === "ids"
        ? { entityId: entity.entityId, schemaVersion: 1 }
        : repo.get(entity.entityId);
    });
  }
  /** Claims the table checked in this transaction, and returns its row after the claim. */
  async function claim(
    access: AuthorizedAccess<"edit">,
    expectedSchemaVersion: number,
    countDelta = 0,
  ) {
    const tableId = access.entity.entityId;
    requireOpenAccess(access);
    await ctx.claimRoot(access);
    // Schema and row writers hold the same root claim until commit.
    const current = and(tableWhere(tableId), eq(dataTables.schemaVersion, expectedSchemaVersion));
    const fields = {
      ...getTableColumns(dataTables),
      variantCatalog: tableVariantCatalog(scope.organizationId, tableId),
    };
    const [table] =
      countDelta === 0
        ? await db.select(fields).from(dataTables).where(current)
        : await db
            .update(dataTables)
            .set({ rowCount: sql`${dataTables.rowCount} + ${countDelta}` })
            .where(and(current, sql`${dataTables.rowCount} + ${countDelta} >= 0`))
            .returning(fields);
    if (!table)
      throw new ConflictError(
        "The table schema or row count changed. Reload the table before retrying.",
      );
    return table;
  }
  async function update(input: UpdateTable) {
    return ctx.transaction(async (tx) => {
      const repo = tableOperations(tx);
      const access = await tx.requireAccess(input.tableId, "owner", { type: "table" });
      const previous = await previousRequest(
        tx,
        "update_table",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      const { variantCatalog, ...claimed } = await repo.claim(access, input.expectedSchemaVersion);
      const catalog = await repo.catalogOf(input.tableId);
      const before = await repo.describe(claimed, access, catalog);
      const columns = input.columns ?? before.columns;
      const metadata = tableMetadata({
        description: input.description ?? before.description,
        aliases: input.aliases ?? before.aliases,
        terms: input.terms ?? before.terms,
        rules: input.rules ?? before.rules,
        actions: input.actions ?? before.actions,
      });
      validateTableAutomation({ columns, rules: metadata.rules, actions: metadata.actions });
      validateColumnChanges(before.columns, columns);
      await validateReferenceColumnChanges(tx, input.tableId, before.columns, columns);
      await validateLookups(tx, input.tableId, columns);
      const primaryColumnId =
        input.primaryColumnId === undefined ? before.primaryColumnId : input.primaryColumnId;
      const definition = resolveDefinition(
        columns,
        before.schemaVersion + 1,
        scope,
        input.tableId,
        primaryColumnId,
        catalog.referenceTargets,
      );
      validateVariantColumns(variantCatalog?.catalog ?? null, definition);
      const primary = primaryColumn(columns, primaryColumnId);
      if (primary?.retired)
        throw new ValidationError("The primary column cannot be retired. Choose another first.");
      const previousPrimary = before.columns.find((column) => column.id === before.primaryColumnId);
      const retitle =
        primaryColumnId !== before.primaryColumnId ||
        (primary?.type === "select" && optionNames(primary) !== optionNames(previousPrimary));
      const views = input.views ?? before.views;
      if (new Set(views.map((view) => view.id)).size !== views.length)
        throw new ValidationError("Use each view ID once.");
      for (const view of views)
        compileQuery(
          columns,
          before.schemaVersion,
          scope,
          {
            tableId: input.tableId,
            filters: view.filters,
            sort: view.sort,
            columnIds: view.visibleColumnIds,
            limit: 50,
          },
          catalog.referenceTargets,
        );
      await tx.db
        .update(dataTables)
        .set({
          views,
          ...metadata,
          schemaVersion: sql`${dataTables.schemaVersion} + 1`,
        })
        .where(tableWhere(input.tableId));
      await tx.updateHeader(input.tableId, { title: input.name ?? before.name });
      const changed = input.columns
        ? columnRows(scope.organizationId, input.tableId, columns).filter(
            ({ definition, position }) => !isDeepStrictEqual(before.columns[position], definition),
          )
        : [];
      if (changed.length) {
        const added = changed.flatMap(({ definition }) =>
          catalog.referenceTargets.has(definition.id) ? [] : [definition],
        );
        const write = () =>
          tx.db
            .insert(tableColumns)
            .values(changed)
            .onConflictDoUpdate({
              target: [tableColumns.organizationId, tableColumns.tableEntityId, tableColumns.id],
              set: {
                definition: sql`excluded.definition`,
                referenceTargetTableId: sql`excluded.reference_target_table_id`,
                position: sql`excluded.position`,
              },
            });
        if (scalarColumns(added).length) await withWorkspaceDdlTimeouts(tx.db, write);
        else await write();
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
        ...metadata,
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
          ...tableMetadata(before),
        },
        {
          name: after.name,
          columns: after.columns,
          views: after.views,
          primaryColumnId: after.primaryColumnId,
          ...metadata,
        },
      );
      await recordRequest(tx, "update_table", input.requestId, input.tableId);
      return after;
    });
  }
  /** Replaces the actor cells that each write sets or clears, for all rows in one set of statements. */
  async function writeActors(tableId: string, columns: TableColumn[], writes: CellWrite[]) {
    const cells = planCellWrites(
      columns.filter((column) => column.type === "actor"),
      writes,
    );
    if (!cells.length) return;
    const actorIds = cells.flatMap((cell) => cell.selected);
    if (actorIds.length) {
      const available = new Set(
        (await workspacePeople(db, scope, [...new Set(actorIds)])).map((person) => person.entityId),
      );
      if (actorIds.some((id) => !available.has(id)))
        throw new ValidationError(
          "An assignee is unavailable in this workspace. Choose an available person; agents cannot be assigned.",
        );
    }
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
      cell.selected.map((actorEntityId) => ({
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
    const storage = tableStorage(scope.organizationId, tableId);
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
          .select({ ...getTableColumns(tableRows), values: storage.values(table.columns) })
          .from(tableRows)
          .innerJoin(storage.table, storage.on(tableRows.entityId))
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
  async function mutate(raw: VariantRowsWrite) {
    const input = parseVariantRows(raw);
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
      const table = { ...claimed, ...(await repo.catalogOf(input.tableId)) };
      const lookupIds = new Set(
        table.columns.filter((column) => column.type === "lookup").map((column) => column.id),
      );
      const writtenValues = (values: RowCells) =>
        storedValues(
          Object.fromEntries(Object.entries(values).filter(([id]) => !lookupIds.has(id))),
        );
      if (!table.variantCatalog && input.mutations.some((row) => row.variant))
        throw new ValidationError("This scope has no variant catalog.");
      const definition = resolveDefinition(
        table.columns,
        table.schemaVersion,
        scope,
        input.tableId,
        table.primaryColumnId,
        table.referenceTargets,
      );
      const storage = tableStorage(scope.organizationId, input.tableId);
      const existing = changedIds.length
        ? await tx.db
            .select({ ...getTableColumns(tableRows), values: storage.values(table.columns) })
            .from(tableRows)
            .innerJoin(storage.table, storage.on(tableRows.entityId))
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
      const primary = table.columns.find((column) => column.id === table.primaryColumnId);
      const variants =
        table.variantCatalog && input.mutations.some((row) => row.action !== "delete")
          ? await tableVariantBatch(
              tx,
              claimed.entityId,
              table.variantCatalog,
              table.columns,
              input.mutations.flatMap((row) =>
                (row.action === "update" || row.action === "apply") && beforeRows.has(row.rowId)
                  ? [row.rowId]
                  : [],
              ),
            )
          : undefined;
      // Configured rows need their identities before defaults can be prepared. Their titles
      // are set below, only after the defaulted values pass the normal Tables validator.
      const variantEntities = variants
        ? await tx.createChildEntities(
            "table_row",
            parent,
            input.mutations.filter((row) => row.action === "create").map(() => ({})),
          )
        : undefined;
      const creates: { mutation: VariantRowsWrite["mutations"][number]; set: RowValues }[] = [];
      const deletes: { rowId: string; expectedVersion: number; before: RowCells }[] = [];
      const updates: {
        rowId: string;
        expectedVersion: number;
        set: RowValues;
        clear: string[];
        before: RowCells;
        referenceNotes?: { fieldId: string; entityId: string; note: string }[];
      }[] = [];
      for (let mutation of input.mutations) {
        if (mutation.action === "create") {
          const entity = variantEntities?.[creates.length];
          const prepared = variants?.prepare(entity!.entityId, {
            creating: true,
            write: mutation.variant,
            values: mutation.values,
            changedFieldIds: Object.keys(mutation.values),
          });
          validateCellWrites(table.columns, { ...prepared?.defaults, ...mutation.values });
          creates.push({
            mutation,
            set: validateValues(definition, { ...prepared?.defaults, ...mutation.values }),
          });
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
        if (mutation.action === "apply") {
          const actionId = mutation.actionId;
          const action = table.actions.find((action) => action.id === actionId);
          if (!action)
            throw new ValidationError("Action is not in this table. Reload its actions.");
          if (beforeRows.get(mutation.rowId)!.version !== mutation.expectedVersion)
            throw new ConflictError("Row changed. Reload it before applying an action.");
          if (action.ruleId) {
            const rule = table.rules.find((rule) => rule.id === action.ruleId);
            if (!rule) throw new ValidationError("Action rule is missing. Reconfigure the action.");
            const guard = compileQuery(
              table.columns,
              table.schemaVersion,
              scope,
              queryRows.parse({ tableId: input.tableId, filters: rule.filters }),
              table.referenceTargets,
            );
            const [eligible] = await tx.db
              .select({ entityId: tableRows.entityId })
              .from(tableRows)
              .innerJoin(storage.table, storage.on(tableRows.entityId))
              .where(and(rowWhere(input.tableId, mutation.rowId), guard.where));
            if (!eligible)
              throw new ValidationError(
                "This row does not satisfy the action's rule. Reload the row.",
              );
          }
          mutation = { ...mutation, action: "update", set: action.set, clear: [] };
        }
        validateCellWrites(table.columns, mutation.set, mutation.clear, before);
        const supplied = validateValues(definition, mutation.set);
        if (mutation.clear.some((id) => Object.hasOwn(supplied, id)))
          throw new ValidationError(
            "Clear only existing columns, and do not also set the same cell.",
          );
        const previousValues = writtenValues(before);
        const finalValues = { ...previousValues, ...supplied };
        for (const id of mutation.clear) delete finalValues[id];
        const diff = variants ? changedCells(definition, previousValues, finalValues) : undefined;
        const prepared = variants?.prepare(mutation.rowId, {
          creating: false,
          write: mutation.variant,
          values: finalValues,
          changedFieldIds: [
            ...new Set([...Object.keys(diff!.before), ...Object.keys(diff!.after)]),
          ],
        });
        if (prepared)
          validateCellWrites(
            table.columns,
            { ...prepared.defaults, ...supplied },
            mutation.clear,
            before,
          );
        const set =
          prepared && Object.keys(prepared.defaults).length
            ? validateValues(definition, { ...prepared.defaults, ...supplied })
            : supplied;
        updates.push({
          rowId: mutation.rowId,
          expectedVersion: mutation.expectedVersion,
          set,
          clear: mutation.clear,
          referenceNotes: mutation.referenceNotes,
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
        }[],
      ) => {
        if (!changes.length) return new Map<string, typeof tableRows.$inferSelect>();
        const recordset = JSON.stringify(
          changes.map((change) => ({
            entity_id: change.rowId,
            expected_version: change.expectedVersion,
          })),
        );
        const changed = await tx.db
          .update(tableRows)
          .set({
            version: sql`${tableRows.version} + 1`,
          })
          .from(
            sql`jsonb_to_recordset(${recordset}::jsonb) AS row_change(entity_id uuid, expected_version integer)`,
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
      const createdEntities =
        variantEntities ??
        (await tx.createChildEntities(
          "table_row",
          parent,
          creates.map(({ set }) => ({ title: objectTitle(definition, set) })),
        ));
      const createdRows = createdEntities.length
        ? await tx.db
            .insert(tableRows)
            .values(
              creates.map((_, index) => ({
                organizationId: scope.organizationId,
                entityId: createdEntities[index]!.entityId,
                tableEntityId: input.tableId,
              })),
            )
            .returning()
        : [];
      const createdValues = createdEntities.map((entity, index) => ({
        entityId: entity.entityId,
        values: creates[index]!.set,
      }));
      await insertScalarRows(
        tx.db,
        scope.organizationId,
        input.tableId,
        table.columns,
        createdValues,
      );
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
        if (table.variantCatalog)
          await tx.db
            .delete(objectVariantRecords)
            .where(
              and(
                eq(objectVariantRecords.organizationId, scope.organizationId),
                eq(objectVariantRecords.objectKey, "table_row"),
                eq(objectVariantRecords.scopeId, input.tableId),
                inArray(objectVariantRecords.entityId, deletedRowIds),
              ),
            );
      }
      const updatedById = await changeRows(updates);
      const updatedValues = updates.map(({ rowId, before, set, clear }) => {
        const values = { ...writtenValues(before), ...set };
        for (const id of clear) delete values[id];
        return { entityId: rowId, values };
      });
      await replaceScalarRows(
        tx.db,
        scope.organizationId,
        input.tableId,
        table.columns,
        updatedValues,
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
      await writeReferenceNotes(tx, input.tableId, table.columns, updates);
      await variants?.save();
      if (updates.length || variantEntities?.length) {
        const titles = [
          ...updates.map(({ rowId, set, clear }) => ({
            entity_id: rowId,
            title:
              primary && (Object.hasOwn(set, primary.id) || clear.includes(primary.id))
                ? objectTitle(definition, set)
                : null,
          })),
          ...(variantEntities
            ? creates.map(({ set }, index) => ({
                entity_id: variantEntities[index]!.entityId,
                title: objectTitle(definition, set),
              }))
            : []),
        ];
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
        for (const record of touched)
          if (retitled.has(record.entityId))
            tx.effects.hint(recordHint(scope.organizationId, record, ["detail"]));
      }
      const scalarValues = new Map(
        [...createdValues, ...updatedValues].map(({ entityId, values }) => [entityId, values]),
      );
      const afterRows = new Map(
        (
          await repo.hydrate(
            [...createdRows, ...updatedById.values()].map((row) => ({
              ...row,
              values: Object.fromEntries(
                scalarColumns(table.columns).flatMap(({ field }) => {
                  const values = scalarValues.get(row.entityId)!;
                  return Object.hasOwn(values, field.id) ? [[field.id, values[field.id]!]] : [];
                }),
              ),
            })),
            table.columns,
          )
        ).map((row) => [row.entityId, row]),
      );
      const audits = new Map<string, ActivityInput>();
      const variantOnlyRows = new Set<string>();
      for (const { rowId, before } of deletes)
        audits.set(
          rowId,
          repo.auditInput(
            input.tableId,
            input.requestId,
            "row_deleted",
            writtenValues(before),
            null,
            rowId,
          ),
        );
      for (const { rowId, before } of updates) {
        const diff = changedCells(
          definition,
          writtenValues(before),
          writtenValues(afterRows.get(rowId)!.values),
        );
        if (!Object.keys(diff.before).length && !Object.keys(diff.after).length)
          variantOnlyRows.add(rowId);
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
      const activities: Parameters<typeof recordActivities>[1] = [];
      const resultRows: Awaited<ReturnType<typeof hydrate>> = [];
      let created = 0;
      for (const mutation of input.mutations) {
        if (mutation.action === "create") {
          const { set } = creates[created]!;
          const entity = createdEntities[created++]!;
          activities.push(
            { entityId: entity.entityId, action: "created" },
            {
              ...repo.auditInput(
                input.tableId,
                input.requestId,
                "row_created",
                null,
                set,
                entity.entityId,
              ),
              variantChange: variants?.changes.get(entity.entityId),
            },
          );
          resultRows.push(afterRows.get(entity.entityId)!);
          continue;
        }
        const activity = audits.get(mutation.rowId)!;
        const variantActivity: (typeof activities)[number] = {
          ...activity,
          variantChange: variants?.changes.get(mutation.rowId),
        };
        if (variants && variantOnlyRows.has(mutation.rowId)) variantActivity.objectOnly = true;
        activities.push(variantActivity);
        const updated = afterRows.get(mutation.rowId);
        if (updated) resultRows.push(updated);
      }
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
          if (entityId === input.tableId) return [];
          return createdIds.has(entityId) ? ["activity"] : undefined;
        },
      );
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
      const sourcesByMessage = new Map<
        string,
        { entityId: string; entityType: "table_row"; accessEntityId: string }[]
      >();
      for (const [index, { mutation }] of creates.entries())
        if (mutation.action === "create" && mutation.sourceMessageId) {
          const group = sourcesByMessage.get(mutation.sourceMessageId) ?? [];
          group.push({
            entityId: createdEntities[index]!.entityId,
            entityType: "table_row",
            accessEntityId: input.tableId,
          });
          sourcesByMessage.set(mutation.sourceMessageId, group);
        }
      for (const [messageId, records] of sourcesByMessage)
        await recordSources(tx, { messageId }, records);
      await tx.touch(input.tableId, []);
      await recordRequest(tx, "mutate_table_rows", input.requestId, input.tableId);
      return {
        tableId: input.tableId,
        schemaVersion: table.schemaVersion,
        rows: resultRows,
        deletedRowIds,
      };
    });
  }
  return {
    list,
    get,
    getForAccess,
    query,
    getRow,
    requireRows,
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
    catalogOf,
    relationships,
    columnsOfTables,
    describe,
    writeActors,
    mutationResult,
    hydrate,
  };
}

/** Reuses table access checked by the caller in this context, including its archive state. */
export function tableForAccess(ctx: RepositoryContext, access: AuthorizedAccess<"view">) {
  return tableOperations(ctx).getForAccess(access);
}

export function tablesRepository(ctx: RepositoryContext) {
  const {
    list,
    get,
    query,
    getRow,
    requireRows,
    row,
    availableActors,
    workspaceActors,
    create,
    update,
    mutate,
    share,
    remove,
    relationships,
    columnsOfTables,
  } = tableOperations(ctx);
  return {
    list,
    listPage: (input: Parameters<typeof listTablePage>[1]) => listTablePage(ctx, input),
    relationships,
    columnsOfTables,
    get,
    query,
    getRow,
    requireRows,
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
