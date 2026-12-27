import { columnDefinition } from "@substrate/contracts/objects/fields";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { actors, entityGrants } from "../../../schema";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";
import { projectRepository } from "../../projects/repository";
import { recordMetadata } from "./metadata";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, userId = "alice", organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId });

for (const multiple of [false, true]) {
  test(`People metadata follows active humans and preserves order (multiple: ${multiple})`, async () => {
    const fixture = await mcpFixture(f);
    const repos = f.forActor(f.alice);
    const key = {
      objectKey: "company" as const,
      entityId: (await repos.companies.createCompany({ name: "Client" })).entityId,
    };
    const field = { id: crypto.randomUUID(), name: "Reviewers", type: "actor" as const, multiple };
    await repos.relations.create({ objectKey: key.objectKey, field, expectedSchemaVersion: 0 });
    const ids = multiple ? [f.bob, f.alice] : [f.bob];
    await repos.relations.patch({
      ...key,
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      expectedValues: { [field.id]: [] },
      set: { [field.id]: ids },
    });
    const read = async () =>
      (
        await fixture.call(
          "get_records",
          { recordId: key.entityId, includeMetadata: true },
          dmTurn(fixture.dm.id),
        )
      ).metadata;
    const initial = await read();
    expect(initial?.relations).toEqual(await repos.relations.get(key));
    expect(initial?.relations?.fields).toEqual([field]);
    expect(initial?.extensions?.values).toEqual({});
    await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
    const filtered = await read();
    expect(JSON.stringify(filtered)).not.toContain(f.bob);
    expect(filtered?.relations).toEqual(await repos.relations.get(key));
  });
}

test("task metadata uses one catalog snapshot and a bounded scalar value read", async () => {
  const task = await recordFixtures.task(context());
  const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Area", type: "text" });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [text],
  });
  await patchObjectExtensions(context(), {
    objectKey: "task",
    entityId: task.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [text.id]: "North" },
  });
  const { entity } = await context().requireAccess(task.entityId, "view", { type: "task" });
  const measured = await measureDatabaseWork(() => recordMetadata(context(), entity));
  expect<unknown>(measured.result.extensions).toEqual({
    schemaVersion: 1,
    version: 1,
    fields: [text],
    values: { [text.id]: "North" },
  });
  expect(measured.result.objects[0]?.extensionRevision).toBe(1);
  expect<unknown>(measured.result.project?.taskExtensions).toEqual({
    schemaVersion: 1,
    fields: [text],
  });
  console.info(`task metadata statements: ${measured.statements}`);
  // Actor/apps/catalog once, independent record access + values, and project detail.
  expect(measured.statements).toBeLessThanOrEqual(6);
});

test("metadata is optional and project reads include task definitions and project-specific options", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const project = await projectRepository(context()).create({
    name: "Release",
    taskLabels: [{ name: "Bug", color: "#ff0000" }],
  });
  const option = { id: crypto.randomUUID(), name: "Europe" };
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Region",
    type: "select",
    options: [option],
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [field],
  });
  const plain = await fixture.call("get_records", { recordId: project.entityId }, turn);
  expect(Object.hasOwn(plain, "metadata")).toBe(false);
  const read = await fixture.call(
    "get_records",
    { recordId: project.entityId, includeMetadata: true },
    turn,
  );
  expect(read.metadata?.project).toEqual({
    id: project.entityId,
    taskLabels: project.taskLabels,
    taskExtensions: { schemaVersion: 1, fields: [field] },
  });
  const task = read.metadata?.objects.find(
    (object) => object.identity.kind === "builtin" && object.identity.key === "task",
  );
  expect(task).toMatchObject({ revision: 1, extensionRevision: 1 });
  expect(task?.fields.find((field) => field.id === "title")).toMatchObject({
    operations: ["read", "write"],
    requiredForIdentity: true,
    canDelete: false,
  });
  expect(task?.fields.find((field) => field.id === "status")).toMatchObject({
    protected: true,
    operations: ["read"],
    requiredForIdentity: false,
    canDelete: false,
  });
  for (const id of ["priority", "dueDate", "description", field.id])
    expect(task?.fields.find((item) => item.id === id)).toMatchObject({
      requiredForIdentity: false,
      canDelete: false,
    });
  expect(JSON.stringify(read.metadata)).not.toContain('"binding"');
});

test("task metadata keeps reference definitions outside the writable scalar schema", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const task = await recordFixtures.task(context());
  const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Area", type: "text" });
  const reference = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related company",
    type: "record",
    types: ["company"],
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [text, reference],
  });
  await patchObjectExtensions(context(), {
    objectKey: "task",
    entityId: task.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [text.id]: "North" },
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 1,
    fields: [{ ...text, name: "Region" }, reference],
  });
  const read = await fixture.call(
    "get_records",
    { recordId: task.entityId, includeMetadata: true },
    turn,
  );
  expect(read.metadata?.extensions).toEqual({
    schemaVersion: 2,
    version: 1,
    fields: [{ ...text, name: "Region" }],
    values: { [text.id]: "North" },
  });
  expect(read.metadata?.project?.taskExtensions.fields.map((field) => field.id)).toEqual([text.id]);
});

test("metadata inherits owner access without granting write access", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const project = await recordFixtures.project(context(f.bob, "bob"));
  expect(
    await rejection(
      fixture.call("get_records", { recordId: project.entityId, includeMetadata: true }, turn),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const read = await fixture.call(
    "get_records",
    { recordId: project.entityId, includeMetadata: true },
    turn,
  );
  expect(read.type === "project" && read.detail.yourLevel).toBe("view");
  expect(read.metadata?.project?.id).toBe(project.entityId);
  expect(
    await rejection(
      fixture.call(
        "create_tasks",
        {
          requestId: crypto.randomUUID(),
          records: [{ projectId: project.entityId, title: "Unauthorized task" }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("metadata does not expose another organization's records", async () => {
  const fixture = await mcpFixture(f);
  const project = await recordFixtures.project(context(f.outsider, "outsider", f.orgB));
  expect(
    await rejection(
      fixture.call(
        "get_records",
        { recordId: project.entityId, includeMetadata: true },
        dmTurn(fixture.dm.id),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("metadata reads do not bypass disabled apps", async () => {
  const fixture = await mcpFixture(f);
  const project = await recordFixtures.project(context());
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect(
    await rejection(
      fixture.call(
        "get_records",
        { recordId: project.entityId, includeMetadata: true },
        dmTurn(fixture.dm.id),
      ),
    ),
  ).toBeInstanceOf(AppDisabledError);
});
