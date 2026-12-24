import type { RelationValues } from "@substrate/contracts/objects/relations";

import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { changeObjectFieldAvailability } from "./field-availability";
import { readFieldManagement } from "./field-management";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
function targetIds(result: RelationValues, id: string) {
  const value = result.values[id];
  return Array.isArray(value) ? value.map((item) => item.entityId) : undefined;
}

test("lookup values follow readable linked records and cannot be written", async () => {
  const repos = f.forActor(f.alice);
  const { entityId } = await repos.companies.createCompany({ name: "Source" });
  const project = await repos.projects.create({ name: "Private" });
  const key = { objectKey: "company" as const, entityId };
  const field = {
    id: crypto.randomUUID(),
    name: "Work",
    type: "record" as const,
    targetObjectKey: "project" as const,
    multiple: false,
  };
  await repos.relations.create({ objectKey: key.objectKey, field, expectedSchemaVersion: 0 });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const management = await readFieldManagement(ctx, { objectKey: key.objectKey });
  const choices = management.lookupTargets?.find((item) => item.referenceFieldId === field.id);
  expect(choices?.fields).toContainEqual({ id: "name", label: "Name" });
  expect(choices?.fields.some((item) => item.id === "archivedByActorEntityId")).toBe(false);
  const lookup = {
    id: crypto.randomUUID(),
    name: "Work name",
    type: "lookup" as const,
    referenceFieldId: field.id,
    targetFieldId: "name",
  };
  const { schemaVersion } = await repos.relations.create({
    objectKey: key.objectKey,
    field: lookup,
    expectedSchemaVersion: 1,
  });
  const patch = {
    ...key,
    expectedSchemaVersion: schemaVersion,
    expectedVersion: 0,
    expectedValues: { [field.id]: [] },
  };
  expect(
    await rejection(
      repos.relations.patch({ ...patch, expectedValues: { [lookup.id]: [] }, clear: [lookup.id] }),
    ),
  ).toBeInstanceOf(ValidationError);
  const linked = await repos.relations.patch({ ...patch, set: { [field.id]: [project.entityId] } });
  expect(linked.values[lookup.id]).toEqual({ type: "lookup", values: ["Private"] });
  expect((await f.forActor(f.bob).relations.get(key)).values).toEqual({
    [lookup.id]: { type: "lookup", values: [] },
  });
  const cleared = await repos.relations.patch({
    ...patch,
    expectedVersion: linked.version,
    expectedValues: { [field.id]: [project.entityId] },
    clear: [field.id],
  });
  expect(cleared.values[lookup.id]).toEqual({ type: "lookup", values: [] });
});

test("disabled target apps and retired People fields cannot be used to add links", async () => {
  const repos = f.forActor(f.alice);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const { entityId } = await repos.companies.createCompany({ name: "Client" });
  const objectKey = "company" as const;
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "tasks"));
  const field = {
    id: crypto.randomUUID(),
    name: "Work",
    type: "record" as const,
    targetObjectKey: "task" as const,
    multiple: false,
  };
  expect(
    await rejection(repos.relations.create({ objectKey, expectedSchemaVersion: 0, field })),
  ).toBeInstanceOf(AppDisabledError);
  const people = { id: field.id, name: "Reviewer", type: "actor" as const, multiple: false };
  await repos.relations.create({ objectKey, expectedSchemaVersion: 0, field: people });
  const change = { objectKey, fieldId: people.id, expectedSchemaVersion: 1 };
  const key = { objectKey, entityId };
  const saved = await repos.relations.patch({
    ...key,
    expectedValues: { [people.id]: [] },
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [people.id]: [f.bob] },
  });
  await changeObjectFieldAvailability(ctx, { ...change, action: "retire" });
  expect(await repos.relations.get(key)).toMatchObject({ fields: [], values: {} });
  expect(
    await rejection(
      repos.relations.patch({
        ...key,
        expectedSchemaVersion: 2,
        expectedVersion: saved.version,
        expectedValues: { [people.id]: [f.bob] },
        clear: [people.id],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  await changeObjectFieldAvailability(ctx, {
    ...change,
    expectedSchemaVersion: 2,
    action: "restore",
  });
  expect(targetIds(await repos.relations.get(key), people.id)).toEqual([f.bob]);
});

test("task variant writes persist ordered links and roll back unauthorized combined changes", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const first = await repos.companies.createCompany({ name: "A" });
  const second = await repos.companies.createCompany({ name: "B" });
  const field = {
    id: crypto.randomUUID(),
    name: "Clients",
    type: "record" as const,
    targetObjectKey: "company" as const,
    multiple: true,
  };
  const { schemaVersion } = await repos.relations.create({
    objectKey: "task",
    expectedSchemaVersion: 0,
    field,
  });
  const write = (expectedVersion: number, ids: string[]) => ({
    expectedVersion,
    expectedSchemaVersion: schemaVersion,
    set: { [field.id]: ids },
  });
  const task = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Original",
    variantExtensions: write(0, [second.entityId, first.entityId]),
  });
  const key = { objectKey: "task" as const, entityId: task.entityId };
  const read = async () => targetIds(await repos.relations.get(key), field.id);
  expect(await read()).toEqual([second.entityId, first.entityId]);
  await repos.tasks.update(task.entityId, {
    variantExtensions: write(1, [first.entityId, second.entityId]),
  });
  expect(await read()).toEqual([first.entityId, second.entityId]);
  expect(
    await rejection(
      repos.tasks.update(task.entityId, {
        title: "Changed",
        variantExtensions: write(2, [f.outsider]),
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await repos.tasks.get(task.entityId)).title).toBe("Original");
  expect(await read()).toEqual([first.entityId, second.entityId]);
  await repos.tasks.update(task.entityId, {
    variantExtensions: {
      expectedVersion: 2,
      expectedSchemaVersion: schemaVersion,
      clear: [field.id],
    },
  });
  expect(await read()).toBeUndefined();
});

test("workspace relations enforce fixed targets, source permissions and versioned replacement", async () => {
  const repos = f.forActor(f.alice);
  const field = {
    id: crypto.randomUUID(),
    name: "Work",
    type: "record" as const,
    targetObjectKey: "project" as const,
    multiple: false,
  };
  const objectKey = "company" as const;
  const create = { objectKey, field, expectedSchemaVersion: 0 };
  expect(await rejection(f.forActor(f.bob).relations.create(create))).toBeInstanceOf(
    AccessDeniedError,
  );
  const { schemaVersion } = await repos.relations.create(create);
  const project = await repos.projects.create({ name: "Private" });
  const second = await repos.projects.create({ name: "Other" });
  for (const name of ["A", "B"]) {
    const source = await repos.companies.createCompany({ name });
    const key = { objectKey, entityId: source.entityId };
    const patch = {
      ...key,
      expectedSchemaVersion: schemaVersion,
      expectedVersion: 0,
      expectedValues: { [field.id]: [] },
    };
    const set = (ids: string[]) => ({ ...patch, set: { [field.id]: ids } });
    for (const ids of [[source.entityId], [project.entityId, second.entityId], [f.outsider]]) {
      expect(await rejection(repos.relations.patch(set(ids)))).toBeInstanceOf(ValidationError);
    }
    expect(
      await rejection(f.forActor(f.bob).relations.patch(set([project.entityId]))),
    ).toBeInstanceOf(ValidationError);
    const saved = await repos.relations.patch(set([project.entityId]));
    expect(saved.values[field.id]).toEqual([
      { entityType: "project", entityId: project.entityId, title: "Private" },
    ]);
    expect((await f.forActor(f.bob).relations.get(key)).values).toEqual({});
    expect(await rejection(repos.relations.patch(set([second.entityId])))).toBeInstanceOf(
      ConflictError,
    );
    expect(
      (
        await repos.relations.patch({
          ...patch,
          expectedVersion: saved.version,
          expectedValues: { [field.id]: [project.entityId] },
          clear: [field.id],
        })
      ).values,
    ).toEqual({});
  }
});

test("a partial task relation cannot be replaced or cleared through either write path", async () => {
  const owner = f.forActor(f.alice);
  const editor = f.forActor(f.bob);
  const shared = await owner.projects.create({ name: "Team" });
  await owner.projects.share(shared.entityId, f.bob, "edit");
  const privateProject = await owner.projects.create({ name: "Private" });
  const field = {
    id: crypto.randomUUID(),
    name: "Projects",
    type: "record" as const,
    targetObjectKey: "project" as const,
    multiple: true,
  };
  const objectKey = "task" as const;
  const { schemaVersion } = await owner.relations.create({
    objectKey,
    field,
    expectedSchemaVersion: 0,
  });
  const task = await owner.tasks.create({ projectEntityId: shared.entityId, title: "Original" });
  const key = { objectKey, entityId: task.entityId };
  const ids = [privateProject.entityId, shared.entityId];
  const saved = await owner.relations.patch({
    ...key,
    expectedValues: { [field.id]: [] },
    expectedVersion: 0,
    expectedSchemaVersion: schemaVersion,
    set: { [field.id]: ids },
  });
  expect(targetIds(await editor.relations.get(key), field.id)).toEqual([shared.entityId]);
  const version = { expectedVersion: saved.version, expectedSchemaVersion: schemaVersion };
  for (const patch of [{ set: { [field.id]: [shared.entityId] } }, { clear: [field.id] }]) {
    expect(
      await rejection(
        editor.relations.patch({
          ...key,
          ...version,
          expectedValues: { [field.id]: [shared.entityId] },
          ...patch,
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        editor.tasks.update(task.entityId, {
          title: "Overwritten",
          variantExtensions: { ...version, ...patch },
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  }
  expect((await owner.tasks.get(task.entityId)).title).toBe("Original");
  expect(await owner.relations.get(key)).toEqual(saved);
  await owner.projects.share(privateProject.entityId, f.bob, "view");
  for (const expected of [[shared.entityId], [...ids].reverse()]) {
    const stale = { ...key, ...version, expectedValues: { [field.id]: expected } };
    for (const patch of [{ clear: [field.id] }, { set: { [field.id]: [shared.entityId] } }])
      expect(await rejection(editor.relations.patch({ ...stale, ...patch }))).toBeInstanceOf(
        ConflictError,
      );
  }
  expect(await owner.relations.get(key)).toEqual(saved);
  const cleared = await editor.relations.patch({
    ...key,
    ...version,
    expectedValues: { [field.id]: ids },
    clear: [field.id],
  });
  expect(cleared.values).toEqual({});
});

test("people are ordered active workspace humans; unrelated edits retain hidden people", async () => {
  const repos = f.forActor(f.alice);
  const { entityId } = await repos.projects.create({ name: "Source" });
  const key = { objectKey: "project" as const, entityId };
  const field = {
    id: crypto.randomUUID(),
    name: "Reviewers",
    type: "actor" as const,
    multiple: true,
  };
  const other = { ...field, id: crypto.randomUUID(), name: "Lead", multiple: false };
  await repos.relations.create({ objectKey: key.objectKey, field, expectedSchemaVersion: 0 });
  const { schemaVersion } = await repos.relations.create({
    objectKey: key.objectKey,
    field: other,
    expectedSchemaVersion: 1,
  });
  const patch = {
    ...key,
    expectedSchemaVersion: schemaVersion,
    expectedVersion: 0,
    expectedValues: { [field.id]: [] },
  };
  const agent = await ownedAgent(f);
  for (const ids of [
    [f.alice, f.alice],
    [f.alice, f.alice.toUpperCase()],
    [f.outsider],
    [entityId],
    [agent.actorId],
  ]) {
    expect(
      await rejection(repos.relations.patch({ ...patch, set: { [field.id]: ids } })),
    ).toBeInstanceOf(ValidationError);
  }
  const saved = await repos.relations.patch({ ...patch, set: { [field.id]: [f.bob, f.alice] } });
  expect(targetIds(saved, field.id)).toEqual([f.bob, f.alice]);
  expect(await rejection(f.forActor(f.bob).relations.get(key))).toBeInstanceOf(AccessDeniedError);
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
  for (const edit of [{ clear: [field.id] }, { set: { [field.id]: [f.alice] } }])
    expect(
      await rejection(
        repos.relations.patch({
          ...patch,
          expectedVersion: saved.version,
          expectedValues: { [field.id]: [f.alice] },
          ...edit,
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  const updated = await repos.relations.patch({
    ...patch,
    expectedValues: { [other.id]: [] },
    expectedVersion: saved.version,
    set: { [other.id]: [f.alice] },
  });
  expect(targetIds(updated, field.id)).toEqual([f.alice]);
  await f.db.update(actors).set({ disabledAt: null }).where(eq(actors.entityId, f.bob));
  expect((await repos.relations.get(key)).values[field.id]).toEqual(saved.values[field.id]);
});
