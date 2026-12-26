import {
  columnDefinition,
  type QueryRows,
  type RowValues,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { fieldCodec, objectTitle, scalarFieldBinding } from "../index";
import { resolveDynamicDefinition } from "./definition";
import { compileQuery, dynamicFieldBinding, type DynamicQueryStorage } from "./query";
import { changedCells, validateColumnChanges, validateValues } from "./values";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { z } from "zod";

const scope = { organizationId: "workspace", actorEntityId: "reader" };
const tableId = crypto.randomUUID();
const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Name", type: "text" });
const date = columnDefinition.parse({ id: crypto.randomUUID(), name: "When", type: "datetime" });
const hidden = columnDefinition.parse({ id: crypto.randomUUID(), name: "Rank", type: "number" });
const storage: DynamicQueryStorage = {
  values: sql<RowValues>`"custom_records"."attributes"`,
  entityId: sql<string>`"custom_records"."id"`,
  actorValue: () => sql`NULL`,
  actorSort: () => sql`NULL`,
  actorMatch: () => sql`false`,
  referencesRecord: () => sql`false`,
};
const definition = (columns: TableColumn[] = [text, date, hidden]) =>
  resolveDynamicDefinition({
    organizationId: scope.organizationId,
    tableId,
    revision: 1,
    columns,
    primaryColumnId: text.id,
    binding: (column) => dynamicFieldBinding(column, storage),
  });
const query: QueryRows = { tableId, filters: [], sort: null, limit: 25 };

test("dynamic definitions normalize written cells, retain omitted cells, and derive titles", () => {
  const resolved = definition();
  const before = { [text.id]: "  Before  ", [date.id]: "2026-01-01T00:00:00.000Z" };
  const set = validateValues(resolved, { [date.id]: "2026-01-02T02:00:00+02:00" });
  expect(set).toEqual({ [date.id]: "2026-01-02T00:00:00.000Z" });
  expect(objectTitle(resolved, { ...before, ...set })).toBe("Before");
  expect(changedCells(resolved, before, { ...before, ...set })).toEqual({
    before: { [date.id]: "2026-01-01T00:00:00.000Z" },
    after: { [date.id]: "2026-01-02T00:00:00.000Z" },
  });
  expect(changedCells(resolved, before, { [text.id]: before[text.id]! })).toEqual({
    before: { [date.id]: before[date.id]! },
    after: {},
  });
  expect(changedCells(resolved, before, { ...before })).toEqual({ before: {}, after: {} });
});

test("dynamic codecs reject fields outside this definition and invalid cell values", () => {
  expect(() => validateValues(definition(), { [crypto.randomUUID()]: "Other object" })).toThrow(
    "not in this table",
  );
  expect(() => validateValues(definition(), { [hidden.id]: "not numeric" })).toThrow(
    'Invalid value for "Rank" (number)',
  );
  expect(() => definition([text, text])).toThrow("defined more than once");
});

test("dynamic bindings validate raw reads without normalizing stored values", () => {
  const binding = dynamicFieldBinding(date, storage);
  const stored = "2026-01-01T02:00:00+02:00";
  expect(binding.read({ [date.id]: stored })).toBe(stored);
  expect(() => binding.read({ [date.id]: { unexpected: "object" } })).toThrow();
  expect(() => binding.read({})).toThrow();
});

test("retired fields are unavailable and lookup cells remain read-only strings", () => {
  const lookup = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related name",
    type: "lookup",
    referenceFieldId: crypto.randomUUID(),
    targetFieldId: "title",
  });
  const columns = [text, { ...hidden, retired: true }, lookup];
  const resolved = definition(columns);
  expect(resolved.fields[hidden.id]).toBeUndefined();
  expect(resolved.fields[lookup.id]!.operations).toEqual(["read"]);
  expect(resolved.fields[lookup.id]!.binding.read({ [lookup.id]: "Formatted target" })).toBe(
    "Formatted target",
  );
  expect(() => validateValues(resolved, { [lookup.id]: "Changed" })).toThrow();
  expect(() =>
    compileQuery(
      columns,
      1,
      scope,
      {
        ...query,
        filters: [{ fieldId: hidden.id, operator: "eq", value: 1 }],
      },
      storage,
    ),
  ).toThrow("not in this table");
  expect(() => definition([{ ...text, retired: true }])).toThrow("cannot be retired");
});

test("dynamic reference predicates reject untyped operands before storage compilation", () => {
  const record = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Record",
    type: "record",
    types: ["company"],
    multiple: false,
  });
  let calls = 0;
  const binding = dynamicFieldBinding(record, {
    ...storage,
    referencesRecord: () => {
      calls++;
      return sql`true`;
    },
  });
  for (const value of [[42], [], { id: "not a list" }]) {
    expect(() => binding.predicate!("any_of", value)).toThrow("non-empty list of IDs");
  }
  expect(calls).toBe(0);
  binding.predicate!("any_of", [crypto.randomUUID()]);
  expect(calls).toBe(1);
});

test("query compilation uses only supplied storage and keeps hidden filter and sort fields out of projection", () => {
  const compiled = compileQuery(
    [text, hidden],
    1,
    scope,
    {
      ...query,
      columnIds: [text.id],
      filters: [{ fieldId: hidden.id, operator: "gte", value: 4 }],
      sort: { fieldId: hidden.id, direction: "desc" },
    },
    storage,
  );
  const dialect = new PgDialect();
  const projection = dialect.sqlToQuery(compiled.values);
  expect(projection.params).toEqual([text.id]);
  expect(projection.sql).toContain('"custom_records"."attributes"');
  const predicate = dialect.sqlToQuery(compiled.where!);
  expect(predicate.params).toEqual([hidden.id, 4]);
  expect(predicate.sql).toContain("::numeric");
  expect(dialect.sqlToQuery(sql.join(compiled.order, sql`, `)).sql).toContain("DESC NULLS LAST");
});

test.each([
  ["eq", "IS NOT DISTINCT FROM"],
  ["neq", "IS DISTINCT FROM"],
  ["gt", ">"],
  ["gte", ">="],
  ["lt", "<"],
  ["lte", "<="],
] as const)(
  "native and dynamic %s filters preserve operands and parameterization",
  (operator, token) => {
    const native = scalarFieldBinding({
      key: "native.rank",
      partition: "domain",
      type: "number",
      codec: fieldCodec((value) => z.number().parse(value)),
      select: sql`native_rank`,
      read: (record) => record.rank,
    });
    const dialect = new PgDialect();
    expect(dialect.sqlToQuery(native.predicate!(operator, 4))).toMatchObject({
      sql: `native_rank ${token} $1`,
      params: [4],
    });
    const dynamic = dynamicFieldBinding(hidden, storage);
    expect(dialect.sqlToQuery(dynamic.predicate!(operator, 4))).toMatchObject({
      sql: `(("custom_records"."attributes" ->> $1))::numeric ${token} $2::numeric`,
      params: [hidden.id, 4],
    });
  },
);

test("shared scalar operators retain text matching and storage-specific empty rules", () => {
  const native = scalarFieldBinding({
    key: "native.name",
    partition: "domain",
    type: "text",
    codec: fieldCodec((value) => z.string().parse(value)),
    select: sql`native_name`,
    read: (record) => record.name,
  });
  const dynamic = dynamicFieldBinding(text, storage);
  const dialect = new PgDialect();
  const needle = "'; DROP TABLE records;--";
  expect(dialect.sqlToQuery(native.predicate!("contains", needle))).toMatchObject({
    sql: "strpos(lower(native_name), lower($1)) > 0",
    params: [needle],
  });
  expect(dialect.sqlToQuery(dynamic.predicate!("contains", needle))).toMatchObject({
    sql: 'strpos(lower(("custom_records"."attributes" ->> $1) COLLATE "C"), lower($2::text COLLATE "C")) > 0',
    params: [text.id, needle],
  });
  expect(dialect.sqlToQuery(native.predicate!("is_empty", undefined))).toMatchObject({
    sql: "native_name IS NULL",
    params: [],
  });
  expect(dialect.sqlToQuery(dynamic.predicate!("is_empty", undefined))).toMatchObject({
    sql: '(("custom_records"."attributes" ->> $1) COLLATE "C" IS NULL OR ("custom_records"."attributes" -> $2) IN (\'""\'::jsonb, \'[]\'::jsonb))',
    params: [text.id, text.id],
  });
  expect(() => native.predicate!("gt", "text")).toThrow("Range filters require numbers or dates.");
  expect(() => dynamic.predicate!("gt", "text")).toThrow(
    "Range filters require a number or date column.",
  );
});

test("cursors are bound to definition, actor, projection and schema revision", () => {
  const first = compileQuery([text, hidden], 1, scope, query, storage);
  const cursor = first.cursor(crypto.randomUUID(), null);
  const page = { ...query, cursor };
  expect(() => compileQuery([text, hidden], 1, scope, page, storage)).not.toThrow();
  expect(() => compileQuery([text, hidden], 2, scope, page, storage)).toThrow("schema changed");
  expect(() =>
    compileQuery([text, hidden], 1, { ...scope, actorEntityId: "other" }, page, storage),
  ).toThrow("schema changed");
  expect(() =>
    compileQuery([text, hidden], 1, scope, { ...page, tableId: crypto.randomUUID() }, storage),
  ).toThrow("schema changed");
  expect(() =>
    compileQuery([text, hidden], 1, scope, { ...page, columnIds: [text.id] }, storage),
  ).toThrow("schema changed");
});

test("definition changes retain current public record-target narrowing and multiplicity rules", () => {
  const record = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Record",
    type: "record",
    types: ["company", "project"],
    multiple: false,
  });
  if (record.type !== "record") throw new Error("Expected a record column.");
  expect(() => validateColumnChanges([record], [{ ...record, types: ["company"] }])).not.toThrow();
  expect(() => validateColumnChanges([record], [{ ...record, multiple: true }])).not.toThrow();
  expect(() => validateColumnChanges([{ ...record, multiple: true }], [record])).toThrow(
    "multiple-record column cannot be narrowed",
  );
});
