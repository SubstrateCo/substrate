import { prepareObjectPatch } from "../../core/objects/changes";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { ValidationError } from "../../errors";
import { projectObject, projectProjection } from "./object";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const dialect = new PgDialect();

test("project fields share normalization and header/domain change partitions", () => {
  const definition = projectObject("org");
  const before = { name: "Launch", description: "Details" };
  expect(prepareObjectPatch(definition, before, { name: " Launch " }).changes).toEqual([]);
  const plan = prepareObjectPatch(definition, before, { name: " Release ", description: "" });
  expect(plan.partitions.get("header")).toEqual({ name: "Release" });
  expect(plan.partitions.get("project")).toEqual({ description: "" });
  for (const name of [" ", "x".repeat(201)])
    expect(() => prepareObjectPatch(definition, before, { name })).toThrow(ValidationError);
});

test("project generic writes cannot bypass native labels, pictures or archive commands", () => {
  for (const field of [
    "taskLabels",
    "image",
    "archivedAt",
    "archivedByActorEntityId",
    "accessEntityId",
  ])
    expect(() => prepareObjectPatch(projectObject("org"), {}, { [field]: null })).toThrow(
      ValidationError,
    );
});

test("project archive attribution is a native protected actor reference", () => {
  const field = projectObject("org").fields.archivedByActorEntityId;
  expect(field.reference).toEqual({
    target: { type: "entities", types: ["actor"] },
    inverse: "archivedProject",
  });
  expect(dialect.sqlToQuery(sql`${field.binding.select}`).sql).toBe(
    '"project_header"."archived_by_actor_entity_id"',
  );
  expect(dialect.sqlToQuery(sql`${projectProjection("org").archivedByActorEntityId}`).sql).toBe(
    '"project_header"."archived_by_actor_entity_id"',
  );
  expect(field.protected).toBe(true);
  expect(field.operations).toEqual(["read"]);
});

test("project projection preserves public keys and native storage bindings", () => {
  const projection = projectProjection("org");
  expect(dialect.sqlToQuery(sql`${projection.name}`).sql).toBe('"project_header"."title"');
  const schema = workspaceSchemaName({ organizationId: "org" });
  const column = `"${schema}"."projects"."description"`;
  expect(
    dialect.sqlToQuery(sql`${projectObject("org").fields.description.binding.select}`).sql,
  ).toBe(column);
  const masked = dialect.sqlToQuery(projection.description);
  expect(masked.sql).toContain(`then ${column} else '' end`);
  expect(masked.params).toEqual(["org", "project", "description"]);
  expect(Object.keys(projection).sort()).toEqual(
    [
      "entityId",
      "organizationId",
      "entityType",
      "audience",
      "description",
      "image",
      "taskLabels",
      "name",
      "archivedAt",
      "archivedByActorEntityId",
    ].sort(),
  );
});
