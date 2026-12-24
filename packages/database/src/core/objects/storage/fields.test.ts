import { columnDefinition, type RowValues } from "@substrate/contracts/tables/input";

import { ValidationError } from "../../../errors";
import { testDatabase } from "../../../testing/database/connection";
import { scalarColumn } from "./columns";
import { workspaceAssignments, workspaceValues } from "./fields";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const first = "018fa81e-ff00-7000-8000-000000000001";
const second = "018fa81e-ff00-7000-8000-000000000002";
const options = [
  { id: first, name: "A" },
  { id: second, name: "B" },
];
const reference = columnDefinition.parse({
  id: crypto.randomUUID(),
  name: "Related",
  type: "record",
  types: ["task"],
});
const fields = [
  { type: "text" },
  { type: "number" },
  { type: "checkbox" },
  { type: "date" },
  { type: "datetime" },
  { type: "url" },
  { type: "select", options },
  { type: "multi_select", options },
  { type: "text" },
].map((field) => columnDefinition.parse({ ...field, id: crypto.randomUUID(), name: field.type }));

propTest(
  "workspace scalar values round trip through PostgreSQL with sparse cells and ordered options",
  property(
    gen.record({
      task: gen.bool(),
      text: gen.array(gen.constantFrom("'", "🌱", "\\", " ", "界"), { maxLength: 20 }),
      number: gen.int(-100000, 100000),
      checked: gen.bool(),
      date: gen.date({ min: Date.UTC(1900, 0), max: Date.UTC(2100, 0) }),
      url: gen.url(),
      selected: gen.constantFrom(first, second),
      multiple: gen.constantFrom([], [first], [first, second], [second, first]),
    }),
    async ({ task, text, number, checked, date, url, selected, multiple }) => {
      const key = task ? "task" : "project";
      const iso = date.toISOString();
      const cells = [
        text.join(""),
        number / 100,
        checked,
        iso.slice(0, 10),
        iso,
        url.href,
        selected,
        [...multiple],
      ];
      const values: RowValues = Object.fromEntries(cells.map((cell, i) => [fields[i]!.id, cell]));
      const columns = fields.map((field) => scalarColumn(field));
      const inputs = columns.map((column, i) => column.value(cells[i] ?? null));
      const names = columns.map((column) => column.name);
      const definitions = [...fields, reference];
      // In SELECT the SET assignments are equality checks against the typed VALUES row.
      const [row] = await testDatabase.execute(sql`
        SELECT ${workspaceValues("org", key, definitions)} AS cells,
          ARRAY[${workspaceAssignments(definitions, values)}] AS matches
        FROM (VALUES (${sql.join(inputs, sql`, `)}))
          AS ${sql.identifier(task ? "tasks" : "projects")} (${sql.join(names, sql`, `)})
      `);
      expect(row).toEqual({ cells: values, matches: [...cells.map(() => true), null] });
    },
  ),
);

test("missing values clear existing cells and references produce no assignments", async () => {
  const text = fields[0]!;
  const [row] = await testDatabase.execute(sql`
    SELECT ${workspaceAssignments([text, reference], {})} AS matches,
      ${workspaceValues("org", "project", [reference])} AS cells
    FROM (VALUES ('existing')) AS projects (${scalarColumn(text).name})
  `);
  expect(row).toEqual({ matches: null, cells: {} });
});

test("invalid cells, unsupported fields and duplicate physical names fail before execution", () => {
  const text = { id: first, type: "text", name: "Text", multiline: false } as const;
  expect(() => workspaceAssignments([text], { [first]: false })).toThrow(ValidationError);
  for (const invalid of [
    [text, { ...text, id: first.toUpperCase() }],
    [columnDefinition.parse({ id: first, type: "actor", name: "Person" })],
    // SAFETY: Deliberately simulate an unsupported persisted definition to test rejection.
    [{ ...text, type: "unknown" as typeof text.type }],
  ]) {
    expect(() => workspaceValues("org", "task", invalid)).toThrow(ValidationError);
    expect(() => workspaceAssignments(invalid, {})).toThrow(ValidationError);
  }
});
