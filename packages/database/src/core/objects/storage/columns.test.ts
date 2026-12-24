import { columnDefinition, type CellValue } from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../errors";
import { testDatabase } from "../../../testing/database/connection";
import { scalarColumn } from "./columns";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const id = "018fa81e-ff00-7000-8000-000000000001";
const first = "018Fa81e-ff00-7000-8000-000000000002";
const second = first.toLowerCase();
const options = [
  { id: first, name: "A" },
  { id: second, name: "B" },
];

test("workspace scalar columns preserve sparse values and use native PostgreSQL types", async () => {
  for (const [definition, value, type, expected] of [
    [{ type: "number" }, 0, "double precision", 0],
    [{ type: "checkbox" }, false, "boolean", false],
    [{ type: "text" }, "O'Brien", "text", "O'Brien"],
    [{ type: "url" }, "https://example.org", "text", "https://example.org"],
    [{ type: "date" }, "2028-02-29", "date", "2028-02-29"],
    [
      { type: "datetime" },
      "2026-01-01T01:00:00+01:00",
      "timestamp with time zone",
      "2026-01-01T00:00:00+00:00",
    ],
    [{ type: "select", options }, first, "text", first],
    [{ type: "multi_select", options }, [second, first], "text[]", [second, first]],
    [{ type: "multi_select", options }, [], "text[]", []],
  ] satisfies [object, CellValue, string, CellValue][]) {
    const field = columnDefinition.parse({ ...definition, id, name: "Field" });
    const column = scalarColumn(field);
    const [row] = await testDatabase.execute(sql`
      SELECT pg_typeof(cell)::text AS type, to_jsonb(cell) AS value, cleared IS NULL AS cleared
      FROM (SELECT ${column.value(value)} AS cell, ${column.value(null)} AS cleared) AS sample
    `);
    expect(row).toEqual({ type, value: expected, cleared: true });
  }
});

test("workspace storage rejects invalid cells before PostgreSQL can coerce them", () => {
  const number = scalarColumn(columnDefinition.parse({ id, name: "Points", type: "number" }));
  expect(() => number.value("12")).toThrow(ValidationError);
  const select = scalarColumn(
    columnDefinition.parse({ id, name: "Stage", type: "select", options }),
  );
  expect(() => select.value(crypto.randomUUID())).toThrow(ValidationError);
  expect(() => select.value(first.toUpperCase())).toThrow(ValidationError);
  const multi = scalarColumn(
    columnDefinition.parse({ id, name: "Tags", type: "multi_select", options }),
  );
  expect(() => multi.value([first, first.toUpperCase()])).toThrow(ValidationError);
  expect(() => multi.value([first, first])).toThrow(ValidationError);
});

test("reference fields cannot bypass relationship storage as scalar IDs", () => {
  for (const definition of [{ type: "actor" }, { type: "record", types: ["task"] }]) {
    const field = columnDefinition.parse({ ...definition, id, name: "Reference" });
    expect(() => scalarColumn(field)).toThrow(ValidationError);
  }
});
