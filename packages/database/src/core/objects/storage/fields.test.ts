import { columnDefinition, type RowValues } from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { RepositoryContext } from "../../repository-context";
import { objectExtensionSchemas } from "../extensions/schema";
import { workspaceAssignments, workspaceValues } from "./fields";
import { applyWorkspaceFields } from "./migrations/apply";
import { workspaceSchemaName } from "./names";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const first = "018Fa81e-ff00-7000-8000-000000000001";
const second = first.toLowerCase();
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
].map((field) => columnDefinition.parse({ ...field, id: crypto.randomUUID(), name: field.type }));
const definitions = [...fields, reference];
const f = setupDatabase({ once: true });
const schema = sql.identifier(workspaceSchemaName({ organizationId: f.orgA }));

beforeAll(async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  await ctx.transaction(async (tx) => {
    const project = await tx.createEntity("project");
    const parent = await tx.requireAccess(project.entityId, "edit");
    const task = await tx.createChildEntity("task", parent);
    await applyWorkspaceFields(tx.db, f.orgA, "project", definitions);
    await applyWorkspaceFields(tx.db, f.orgA, "task", definitions);
    await tx.db.execute(sql`INSERT INTO ${schema}.projects (organization_id, entity_id)
      VALUES (${f.orgA}, ${project.entityId})`);
    await tx.db
      .execute(sql`INSERT INTO ${schema}.tasks (organization_id, entity_id, project_entity_id)
      VALUES (${f.orgA}, ${task.entityId}, ${project.entityId})`);
  });
});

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
      const table = sql`${schema}.${sql.identifier(task ? "tasks" : "projects")}`;
      await f.db.execute(sql`UPDATE ${table} SET ${workspaceAssignments(definitions, values)}`);
      const [row] = await f.db.execute(
        sql`SELECT ${workspaceValues(f.orgA, key, definitions)} AS cells FROM ${table}`,
      );
      expect(row).toEqual({ cells: values });
    },
  ),
);

test("missing values clear existing cells and references produce no assignments", async () => {
  const text = fields[0]!;
  const tags = fields[7]!;
  const values = { [text.id]: "existing", [tags.id]: [second, first] };
  await f.db.execute(
    sql`UPDATE ${schema}.projects SET ${workspaceAssignments(definitions, values)}`,
  );
  const [row] = await f.db.execute(sql`
    UPDATE ${schema}.projects SET ${workspaceAssignments([text, reference], {})}
    RETURNING ${workspaceValues(f.orgA, "project", definitions)} AS cells,
      ${workspaceValues(f.orgA, "project", [reference])} AS refs
  `);
  expect(row).toEqual({ cells: { [tags.id]: [second, first] }, refs: {} });
});

test("task timestamps round trip as ISO UTC under a different session time zone", async () => {
  const time = fields[4]!;
  const values = { [time.id]: "2026-06-15T01:00:00.007+02:00" };
  await f.db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL TIME ZONE 'America/New_York'`);
    await tx.execute(sql`UPDATE ${schema}.tasks SET ${workspaceAssignments(definitions, values)}`);
    const [row] = await tx.execute(
      sql`SELECT ${workspaceValues(f.orgA, "task", definitions)} AS cells FROM ${schema}.tasks`,
    );
    expect(row).toEqual({ cells: { [time.id]: "2026-06-14T23:00:00.007Z" } });
  });
});

test("invalid cells, unsupported fields and duplicate physical names fail before execution", () => {
  const text = { id: first, type: "text", name: "Text", multiline: false } as const;
  expect(() => workspaceAssignments([text], { [first]: false })).toThrow(ValidationError);
  for (const invalid of [
    [text, { ...text, id: first.toUpperCase() }],
    [columnDefinition.parse({ id: first, type: "actor", name: "Person" })],
  ]) {
    expect(() => workspaceValues("org", "task", invalid)).toThrow(ValidationError);
    expect(() => workspaceAssignments(invalid, {})).toThrow(ValidationError);
  }
});

test("the raw JSONB boundary rejects corrupt catalog definitions", async () => {
  for (const type of ["unknown", 'text"; DROP TABLE tasks; --']) {
    const id = crypto.randomUUID();
    const definition = { id, name: "Corrupt", type };
    const error = await rejection(
      f.db.transaction(async (tx) => {
        await tx
          .insert(objectExtensionSchemas)
          .values({ organizationId: f.orgA, objectKey: "task" })
          .onConflictDoNothing();
        await tx.execute(sql`
          INSERT INTO object_extension_fields (organization_id, object_key, field_id, owner, definition)
          VALUES (${f.orgA}, 'task', ${id}, 'workspace', ${JSON.stringify(definition)}::jsonb)
        `);
      }),
    );
    expect(error).toMatchObject({
      cause: { code: "23514", message: "Invalid workspace field batch" },
    });
  }
});
