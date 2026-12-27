import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { entities } from "../../core/entities/schema";
import { prepareObjectPatch } from "../../core/objects/changes";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { ConflictError, ValidationError } from "../../errors";
import { nativeTaskStatus } from "./configuration";
import type { TaskFields } from "./contracts";
import { taskObject, taskProjection } from "./object";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const dialect = new PgDialect();
const schema = workspaceSchemaName({ organizationId: "org" });

test("native variants reject unknown IDs while retaining conflicts for stale Standard writes", () => {
  const projectId = crypto.randomUUID();
  const standard = standardTaskConfiguration(projectId).catalog.defaultVariantId!;
  expect(() =>
    nativeTaskStatus(projectId, "not_started", {
      variantId: crypto.randomUUID(),
      expectedRevision: 1,
      expectedVersion: 0,
    }),
  ).toThrow(ValidationError);
  for (const version of [
    { expectedRevision: 1, expectedVersion: 0 },
    { expectedRevision: 0, expectedVersion: 1 },
  ])
    expect(() =>
      nativeTaskStatus(projectId, "not_started", {
        variantId: standard,
        ...version,
      }),
    ).toThrow(ConflictError);
});

test("task descriptive plans trim titles, retain omitted values and partition clears", () => {
  const before = {
    title: "Ship",
    description: "Details",
    priority: "none",
    dueDate: "2028-02-29",
  } satisfies Pick<TaskFields, "title" | "description" | "priority" | "dueDate">;
  const plan = prepareObjectPatch(taskObject("org"), before, {
    title: "  Release  ",
    description: undefined,
    dueDate: null,
  });
  expect(plan.after).toEqual({ ...before, title: "Release", dueDate: null });
  expect(plan.partitions.get("header")).toEqual({ title: "Release" });
  expect(plan.partitions.get("task")).toEqual({ dueDate: null });
  expect(prepareObjectPatch(taskObject("org"), before, { title: " Ship " }).changes).toEqual([]);
});

test("generic task patches cannot move, reassign or transition a task", () => {
  const definition = taskObject("org");
  for (const field of ["projectEntityId", "parentTaskEntityId", "assigneeActorEntityId", "status"])
    expect(() => prepareObjectPatch(definition, {}, { [field]: "other" })).toThrow(ValidationError);
});

test("task reference metadata describes native targets and inverse navigation without enabling writes", () => {
  const { fields } = taskObject("org");
  expect(fields.projectEntityId.reference).toEqual({
    target: { type: "entities", types: ["project"] },
    inverse: "task",
  });
  expect(dialect.sqlToQuery(sql`${fields.projectEntityId.binding.select}`).sql).toBe(
    `"${schema}"."tasks"."project_entity_id"`,
  );
  expect(fields.parentTaskEntityId.reference).toEqual({
    target: { type: "entities", types: ["task"] },
    inverse: "subtask",
  });
  expect(dialect.sqlToQuery(sql`${fields.parentTaskEntityId.binding.select}`).sql).toBe(
    `"${schema}"."tasks"."parent_task_entity_id"`,
  );
  expect(fields.assigneeActorEntityId.reference).toEqual({
    target: { type: "entities", types: ["actor"] },
    inverse: "task",
  });
  expect(dialect.sqlToQuery(sql`${fields.assigneeActorEntityId.binding.select}`).sql).toBe(
    '"task_header"."responsible_actor_entity_id"',
  );
  for (const field of [
    fields.projectEntityId,
    fields.parentTaskEntityId,
    fields.assigneeActorEntityId,
  ]) {
    expect(field.protected).toBe(true);
    expect(field.operations).toEqual(["read"]);
  }
});

test("task codecs retain native limits and real-date validation", () => {
  const definition = taskObject("org");
  for (const patch of [
    { title: " " },
    { title: "x".repeat(301) },
    { priority: "unknown" },
    { dueDate: "2026-02-29" },
    { dueDate: "2026-2-01" },
  ])
    expect(() => prepareObjectPatch(definition, {}, patch)).toThrow(ValidationError);
  expect(
    prepareObjectPatch(
      definition,
      {},
      {
        description: "x".repeat(10_001),
        dueDate: "2028-02-29",
      },
    ).normalized,
  ).toEqual({ description: "x".repeat(10_001), dueDate: "2028-02-29" });
});

test("task projections bind the joined header without adding object metadata to responses", () => {
  const detail = taskProjection("org");
  const list = taskProjection("org", entities);
  expect(dialect.sqlToQuery(sql`${detail.title}`).sql).toBe('"task_header"."title"');
  expect(dialect.sqlToQuery(sql`${list.title}`).sql).toBe('"entities"."title"');
  expect(dialect.sqlToQuery(sql`${list.assigneeActorEntityId}`).sql).toBe(
    '"entities"."responsible_actor_entity_id"',
  );
  const column = `"${schema}"."tasks"."description"`;
  expect(dialect.sqlToQuery(sql`${taskObject("org").fields.description.binding.select}`).sql).toBe(
    column,
  );
  const masked = dialect.sqlToQuery(detail.description);
  expect(masked.sql).toContain(`then ${column} else '' end`);
  expect(masked.params).toEqual(["org", "task", "description"]);
  expect(Object.keys(detail).sort()).toEqual(
    [
      "entityId",
      "organizationId",
      "entityType",
      "projectEntityId",
      "parentTaskEntityId",
      "description",
      "status",
      "priority",
      "dueDate",
      "labelIds",
      "sourceThreadDiscussion",
      "title",
      "assigneeActorEntityId",
    ].sort(),
  );
  expect(Object.keys(list).sort()).toEqual(Object.keys(detail).sort());
});
