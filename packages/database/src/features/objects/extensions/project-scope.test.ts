import type { PublishProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { objectExtensionValues } from "../../../core/objects/extensions/schema";
import { fieldColumnName } from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { recordMetadata } from "../../mcp/records/metadata";
import { taskConfiguration } from "../../tasks/configuration";
import { workspaceTasks } from "../../tasks/tasks.schema";
import { objectsRepository } from "../discovery";
import { objectVariantRecords } from "../variants/schema";
import { readExtensionSchema } from "./catalog";
import {
  patchObjectExtensions,
  queryObjectExtensions,
  readObjectExtensions,
  readScalarObjectExtensions,
} from "./repository";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

async function project(name: string) {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name });
  // Existing tasks deliberately have no stored variant membership.
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: name });
  const configuration = await repos.projects.taskConfiguration(project.entityId);
  const {
    canEdit: _canEdit,
    revision,
    catalogRevision: _catalogRevision,
    extensionSchemaVersion: _schemaVersion,
    ...rest
  } = configuration;
  const input: PublishProjectTaskConfiguration = { ...rest, expectedRevision: revision };
  const fieldId = crypto.randomUUID();
  input.fields.push({ id: fieldId, name: `${name} private field`, type: "text" });
  input.catalog.variants[0]!.fields.push({ fieldId });
  input.layouts[0]!.sections[0]!.items.push(fieldId);
  await repos.projects.publishTaskConfiguration(project.entityId, input);
  return { id: project.entityId, taskId: task.entityId, fieldId };
}

test("direct patches resolve virtual Standard membership and reject another project's set and clear", async () => {
  const a = await project("A");
  const b = await project("B");
  const schema = await readExtensionSchema(ctx(), "task");
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  const patched = await patchObjectExtensions(ctx(), {
    objectKey: "task",
    entityId: a.taskId,
    expectedSchemaVersion: schema.revision,
    expectedVersion: 0,
    set: { [a.fieldId]: "A only" },
  });
  expect(patched.values).toEqual({ [a.fieldId]: "A only" });
  const [membership] = await f.db
    .select()
    .from(objectVariantRecords)
    .where(eq(objectVariantRecords.entityId, a.taskId));
  expect(membership).toMatchObject({ scopeId: a.id });
  for (const change of [{ set: { [a.fieldId]: "stolen" } }, { clear: [a.fieldId] }])
    expect(
      await rejection(
        patchObjectExtensions(ctx(), {
          objectKey: "task",
          entityId: b.taskId,
          expectedSchemaVersion: schema.revision,
          expectedVersion: 0,
          ...change,
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  expect(
    await f.db
      .select()
      .from(objectExtensionValues)
      .where(eq(objectExtensionValues.entityId, b.taskId)),
  ).toHaveLength(0);
  expect(
    (await readObjectExtensions(ctx(), { objectKey: "task", entityId: a.taskId })).values,
  ).toEqual({ [a.fieldId]: "A only" });
});

test("shared reads, task models, discovery and MCP metadata hide foreign project fields and retained cells", async () => {
  const a = await project("A");
  const b = await project("B");
  // A task moved between projects can retain old extension cells. They are not current authority.
  const tasks = workspaceTasks(f.orgA);
  const retained = sql.identifier(fieldColumnName(a.fieldId));
  const visible = sql.identifier(fieldColumnName(b.fieldId));
  await f.db.execute(sql`UPDATE ${tasks} SET ${retained} = 'retained secret',
    ${visible} = 'visible', extension_version = 1 WHERE entity_id = ${b.taskId}`);
  const read = () =>
    f.db
      .select({
        retained: sql`${retained}`,
        visible: sql`${visible}`,
        version: sql`extension_version`,
      })
      .from(tasks)
      .where(eq(tasks.entityId, b.taskId));
  const schema = await readExtensionSchema(ctx(), "task");
  const expected = { [b.fieldId]: "visible" };
  expect(
    (await readObjectExtensions(ctx(), { objectKey: "task", entityId: b.taskId })).values,
  ).toEqual(expected);
  expect((await readScalarObjectExtensions(ctx(), schema, b.taskId)).values).toEqual(expected);
  expect(
    await rejection(
      readObjectExtensions(ctx(), {
        objectKey: "task",
        entityId: b.taskId,
        fieldIds: [a.fieldId],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const task = await f.forActor(f.alice).tasks.get(b.taskId);
  expect((await taskConfiguration(ctx(), task)).extensions.values).toEqual(expected);
  const metadata = await recordMetadata(
    ctx(),
    (await ctx().requireAccess(b.taskId, "view")).entity,
  );
  expect(metadata.extensions?.fields.map((field) => field.id)).toEqual([b.fieldId]);
  expect(metadata.extensions?.values).toEqual(expected);
  expect(metadata.project?.taskExtensions.fields.map((field) => field.id)).toEqual([b.fieldId]);
  const projectMetadata = await recordMetadata(
    ctx(),
    (await ctx().requireAccess(b.id, "view")).entity,
  );
  expect(projectMetadata.project?.taskExtensions.fields.map((field) => field.id)).toEqual([
    b.fieldId,
  ]);
  const discovery = await objectsRepository(ctx()).get({ kind: "builtin", key: "task" });
  expect(discovery.fields.some((field) => field.id === a.fieldId || field.id === b.fieldId)).toBe(
    false,
  );
  const page = await queryObjectExtensions(ctx(), {
    objectKey: "task",
    expectedSchemaVersion: schema.revision,
  });
  expect(page.records.find((record) => record.entityId === b.taskId)?.values).toEqual({});
  expect(
    await rejection(
      queryObjectExtensions(ctx(), {
        objectKey: "task",
        expectedSchemaVersion: schema.revision,
        filters: [{ fieldId: a.fieldId, operator: "eq", value: "retained secret" }],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const patched = await patchObjectExtensions(ctx(), {
    objectKey: "task",
    entityId: b.taskId,
    expectedSchemaVersion: schema.revision,
    expectedVersion: 1,
    set: { [b.fieldId]: "updated" },
  });
  expect(patched.values).toEqual({ [b.fieldId]: "updated" });
  expect(await read()).toEqual([{ retained: "retained secret", visible: "updated", version: 2 }]);
  await f.forActor(f.alice).tasks.update(b.taskId, {
    variantExtensions: {
      expectedSchemaVersion: schema.revision,
      expectedVersion: 2,
      clear: [b.fieldId],
    },
  });
  expect(
    (await readObjectExtensions(ctx(), { objectKey: "task", entityId: b.taskId })).values,
  ).toEqual({});
  expect(await read()).toEqual([{ retained: "retained secret", visible: null, version: 3 }]);
  expect(await f.db.select().from(objectExtensionValues)).toHaveLength(0);
});

test("combined native task writes cannot set or clear fields owned by another project", async () => {
  const a = await project("A");
  const b = await project("B");
  const repos = f.forActor(f.alice);
  const schema = await readExtensionSchema(ctx(), "task");
  for (const change of [{ set: { [a.fieldId]: "stolen" } }, { clear: [a.fieldId] }]) {
    expect(
      await rejection(
        repos.tasks.update(b.taskId, {
          title: "Must roll back",
          variantExtensions: {
            expectedSchemaVersion: schema.revision,
            expectedVersion: 0,
            ...change,
          },
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect((await repos.tasks.get(b.taskId)).title).toBe("B");
  }
  expect(
    await rejection(
      repos.tasks.create({
        projectEntityId: b.id,
        title: "Invalid creation",
        variantExtensions: {
          expectedSchemaVersion: schema.revision,
          expectedVersion: 0,
          set: { [a.fieldId]: "stolen" },
        },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});
