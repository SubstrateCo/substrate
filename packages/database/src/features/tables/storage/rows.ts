import type { RowValues, TableColumn } from "@substrate/contracts/tables/input";

import type { DatabaseExecutor } from "../../../core/executor";
import { scalarColumn } from "../../../core/objects/storage/columns";
import { workspaceJsonValue } from "../../../core/objects/storage/fields";
import {
  fieldColumnName,
  objectTableName,
  workspaceSchemaName,
} from "../../../core/objects/storage/names";
import { ValidationError } from "../../../errors";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

export function tableStorageName(organizationId: string, tableId: string) {
  return sql`${sql.identifier(workspaceSchemaName({ organizationId }))}.${sql.identifier(objectTableName(tableId))}`;
}

export function scalarColumns(columns: readonly TableColumn[]) {
  return columns.flatMap((column) =>
    ["actor", "record", "lookup"].includes(column.type) ? [] : [scalarColumn(column)],
  );
}

/** Join this table once. Projections and predicates then share its typed cells. */
export function tableStorage(organizationId: string, tableId: string) {
  const table = tableStorageName(organizationId, tableId);
  return {
    table,
    on(rowEntityId: SQLWrapper) {
      return sql`${table}.entity_id = ${rowEntityId}`;
    },
    cell(column: TableColumn) {
      return sql`${table}.${sql.identifier(fieldColumnName(column.id))}`;
    },
    values(columns: readonly TableColumn[], columnIds?: readonly string[]): SQL<RowValues> {
      const selected = columnIds ? new Set(columnIds) : undefined;
      const pairs = scalarColumns(columns)
        .filter(({ field }) => !selected || selected.has(field.id))
        .map(({ field, name }) => {
          const cell = sql`${table}.${name}`;
          return sql`${field.id}::text, ${workspaceJsonValue(field.type, cell)}`;
        });
      return sql<RowValues>`jsonb_strip_nulls(jsonb_build_object(${sql.join(pairs, sql`, `)}))`;
    },
  };
}

export interface ScalarRowWrite {
  readonly entityId: string;
  readonly values: RowValues;
}

/** Insert metadata first: the physical row is bound to public.table_rows by a composite FK. */
export async function insertScalarRows(
  db: DatabaseExecutor,
  organizationId: string,
  tableId: string,
  columns: readonly TableColumn[],
  rows: readonly ScalarRowWrite[],
) {
  if (!rows.length) return;
  const fields = scalarColumns(columns);
  const names = fields.map(({ name }) => name);
  const tuples = rows.map(
    (row) =>
      sql`(${organizationId}, ${tableId}::uuid, ${row.entityId}::uuid${
        fields.length
          ? sql`, ${sql.join(
              fields.map(({ field, value }) => value(row.values[field.id] ?? null)),
              sql`, `,
            )}`
          : sql``
      })`,
  );
  await db.execute(sql`INSERT INTO ${tableStorageName(organizationId, tableId)}
    (organization_id, table_entity_id, entity_id${names.length ? sql`, ${sql.join(names, sql`, `)}` : sql``})
    VALUES ${sql.join(tuples, sql`, `)}`);
}

/** Replace scalar cells for the supplied rows. Omitted cells are cleared, as in RowValues writes. */
export async function replaceScalarRows(
  db: DatabaseExecutor,
  organizationId: string,
  tableId: string,
  columns: readonly TableColumn[],
  rows: readonly ScalarRowWrite[],
) {
  if (!rows.length) return;
  const fields = scalarColumns(columns);
  if (!fields.length) return;
  const ids = new Set(rows.map(({ entityId }) => entityId));
  if (ids.size !== rows.length) throw new ValidationError("Duplicate table row.");
  const tuples = rows.map(
    (row) =>
      sql`(${row.entityId}::uuid, ${sql.join(
        fields.map(({ field, value }) => value(row.values[field.id] ?? null)),
        sql`, `,
      )})`,
  );
  const names = fields.map(({ name }) => name);
  await db.execute(sql`UPDATE ${tableStorageName(organizationId, tableId)} AS target
    SET ${sql.join(
      names.map((name) => sql`${name} = source.${name}`),
      sql`, `,
    )}
    FROM (VALUES ${sql.join(tuples, sql`, `)}) AS source(entity_id, ${sql.join(names, sql`, `)})
    WHERE target.entity_id = source.entity_id AND target.organization_id = ${organizationId}
      AND target.table_entity_id = ${tableId}::uuid`);
}
