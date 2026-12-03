import { entityTypes, recordTypes } from "@substrate/contracts/records";

import * as schema from "./index";
import { expect, test } from "bun:test";
import { is, SQL } from "drizzle-orm";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";

const dialect = new PgDialect();
const render = (value: SQL) => dialect.sqlToQuery(value).sql;
const tables = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableConfig(table));
const columnNames = (columns: { name: string }[]) => columns.map((column) => column.name).join();

/** Entity-backed tables: an `entity_type` column and `entity_id` as the primary key. */
const entityTables = tables.filter(
  (table) =>
    table.name !== "entities" &&
    table.columns.some((column) => column.name === "entity_type") &&
    columnNames(table.columns.filter((column) => column.primary)) === "entity_id",
);

/** The entity type a table holds, from its generated `entity_type` or its type check. */
function tableEntityType(table: (typeof tables)[number]) {
  const column = table.columns.find((value) => value.name === "entity_type")!;
  const generated = column.generated?.as;
  const source = [
    ...(is(generated, SQL) ? [render(generated)] : []),
    ...table.checks.map((check) => render(check.value)),
  ].join(" ");
  return /'(\w+)'(?:::entity_type)?/.exec(
    source.replace(/.*entity_type"?(?:::text)? = /s, ""),
  )?.[1];
}

/**
 * Child entities are referenced with their parent, so their unique key names the parent too.
 * Each entry gives the reason.
 */
const childKeys = {
  table_rows: "Referenced with its table: unique(organization_id, table_entity_id, entity_id).",
} satisfies Record<string, string>;

/** `*_entity_id` columns whose organization column has another name. Each entry gives the reason. */
const otherOrganizationColumns = {
  "entity_attachments.added_by_actor_entity_id":
    "The file's organization (file_organization_id) binds the actor who attached it.",
  "meeting_calls.host_actor_entity_id":
    "The channel's approved external host is bound to host_organization_id.",
  "meeting_endpoints.actor_entity_id":
    "Explicit channel sharing admits humans bound to actor_organization_id.",
  "meeting_rings.caller_actor_entity_id":
    "The approved channel caller is bound to caller_organization_id.",
  "meeting_rings.target_actor_entity_id":
    "The approved channel recipient is bound to target_organization_id.",
} satisfies Record<string, string>;

/** Header column names that an entity-backed table may still declare. Each entry gives the reason. */
const headerColumnExceptions = {
  "calendars.owner_actor_entity_id":
    "The credential owner who syncs the calendar is structure, not a responsibility.",
} satisfies Record<string, string>;

const headerColumns = [
  "title",
  "name",
  "display_name",
  "archived_at",
  "owner_actor_entity_id",
  "assignee_actor_entity_id",
];

test("entity-backed tables bind their entity and can be referenced by organization", () => {
  const problems = entityTables.flatMap((table) => {
    const bound = table.foreignKeys.some((key) => {
      const reference = key.reference();
      return (
        getTableConfig(reference.foreignTable).name === "entities" &&
        columnNames(reference.columns) === "organization_id,entity_id,entity_type"
      );
    });
    const referable =
      Object.hasOwn(childKeys, table.name) ||
      table.uniqueConstraints.some(
        (unique) => columnNames(unique.columns) === "organization_id,entity_id",
      );
    return [
      ...(bound ? [] : [`${table.name} has no (organization_id, entity_id, entity_type) key`]),
      ...(referable ? [] : [`${table.name} has no unique (organization_id, entity_id)`]),
    ];
  });
  expect(problems).toEqual([]);
  for (const name of Object.keys(childKeys))
    expect(entityTables.map((table) => table.name)).toContain(name);
});

test("entity references in organization-owned tables start their key with organization_id", () => {
  const problems = tables.flatMap((table) => {
    if (!table.columns.some((column) => column.name === "organization_id")) return [];
    return table.columns
      .filter((column) => column.name.endsWith("_entity_id"))
      .filter((column) => !Object.hasOwn(otherOrganizationColumns, `${table.name}.${column.name}`))
      .filter(
        (column) =>
          !table.foreignKeys.some((key) => {
            const columns = key.reference().columns.map((value) => value.name);
            return columns[0] === "organization_id" && columns.includes(column.name);
          }),
      )
      .map((column) => `${table.name}.${column.name}`);
  });
  expect(problems).toEqual([]);
  for (const name of Object.keys(otherOrganizationColumns)) {
    const [tableName, column] = name.split(".");
    expect(
      tables.find((table) => table.name === tableName)?.columns.map((value) => value.name),
    ).toContain(column);
  }
});

test("entity-backed tables leave the record header to entities", () => {
  const declared = entityTables.flatMap((table) =>
    table.columns
      .filter((column) => headerColumns.includes(column.name))
      .map((column) => `${table.name}.${column.name}`),
  );
  expect(declared.filter((name) => !Object.hasOwn(headerColumnExceptions, name))).toEqual([]);
  expect(declared).toEqual(expect.arrayContaining(Object.keys(headerColumnExceptions)));
});

test("every entity type has a record type and, except actors, a domain table", () => {
  const stored = new Set(entityTables.map(tableEntityType));
  expect(entityTypes.filter((type) => !Object.hasOwn(recordTypes, type))).toEqual([]);
  expect(entityTypes.filter((type) => type !== "actor" && !stored.has(type))).toEqual([]);
  expect(
    [...stored].filter((type) => !type || !entityTypes.some((value) => value === type)),
  ).toEqual([]);
});
