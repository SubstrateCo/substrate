import { actors } from "../../core/actors/schema";
import {
  objectExtensionReferences,
  objectExtensionSchemas,
} from "../../core/objects/extensions/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../testing/locks";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const owner = f.forActor(f.alice);
  const editor = f.forActor(f.bob);
  const project = async (name: string) => {
    const { entityId } = await owner.projects.create({ name });
    await owner.projects.share(entityId, f.bob, "edit");
    return entityId;
  };
  const sourceProject = await project("Source");
  const targetProject = await project("Target");
  const destination = await project("Destination");
  const task = async (projectEntityId: string, title: string) =>
    (await owner.tasks.create({ projectEntityId, title })).entityId;
  const source = await task(sourceProject, "Original");
  const first = await task(targetProject, "First");
  const second = await task(targetProject, "Second");
  const fieldId = crypto.randomUUID();
  const key = { objectKey: "task", entityId: source } as const;
  const { schemaVersion } = await owner.relations.create({
    objectKey: "task",
    expectedSchemaVersion: 0,
    field: {
      id: fieldId,
      name: "Related",
      type: "record",
      targetObjectKey: "task",
      multiple: true,
    },
  });
  const patch = (expectedVersion: number, ids: string[]) => ({
    expectedSchemaVersion: schemaVersion,
    expectedVersion,
    set: { [fieldId]: ids },
  });
  const write = (version: number, ids: string[], expected: string[] = []) =>
    editor.relations.patch({
      ...key,
      ...patch(version, ids),
      expectedValues: { [fieldId]: expected },
    });
  const read = () => owner.relations.get(key);
  return {
    owner,
    editor,
    sourceProject,
    targetProject,
    destination,
    source,
    first,
    second,
    fieldId,
    patch,
    write,
    read,
  };
}

async function race(
  source: string,
  wait: "schema" | "links",
  write: () => Promise<object>,
  change: () => Promise<void>,
) {
  const { pending } = await f.db.transaction(async (tx) => {
    if (wait === "schema")
      await tx
        .update(objectExtensionSchemas)
        .set({ writeRevision: sql`${objectExtensionSchemas.writeRevision}` })
        .where(
          and(
            eq(objectExtensionSchemas.organizationId, f.orgA),
            eq(objectExtensionSchemas.objectKey, "task"),
          ),
        );
    else
      await tx
        .update(objectExtensionReferences)
        .set({ position: sql`${objectExtensionReferences.position}` })
        .where(eq(objectExtensionReferences.entityId, source));
    const holder = await backendOf(tx);
    const pending = rejection(write());
    await untilBlockedBy(holder, pending);
    await change();
    return { pending };
  });
  return pending;
}

for (const change of ["revoke", "move", "archive", "archive via dedicated patch"] as const)
  test(`a source ${change} during the schema claim rejects the pending extension-only write`, async () => {
    const x = await fixture();
    const before = await x.read();
    const error = await race(
      x.source,
      "schema",
      () =>
        change === "archive via dedicated patch"
          ? x.write(0, [x.first])
          : x.editor.tasks.update(x.source, { variantExtensions: x.patch(0, [x.first]) }),
      async () => {
        if (change === "revoke") await x.owner.projects.revoke(x.sourceProject, f.bob);
        else if (change === "move")
          await x.owner.tasks.move(x.source, x.sourceProject, x.destination, null);
        else await x.owner.tasks.setArchived(x.source, true);
      },
    );
    if (change === "revoke") expect(error).toBeInstanceOf(AccessDeniedError);
    else expect(error).toBeInstanceOf(change === "move" ? ConflictError : ValidationError);
    expect(await x.read()).toEqual(before);
  });

for (const change of ["revoke", "move", "archive"] as const)
  test(`a target ${change} while replacing links rolls back the entire edit`, async () => {
    const x = await fixture();
    const before = await x.write(0, [x.first]);
    const error = await race(
      x.source,
      "links",
      () =>
        change === "archive"
          ? x.editor.tasks.update(x.source, {
              title: "Must roll back",
              variantExtensions: x.patch(1, [x.second]),
            })
          : x.write(1, [x.second], [x.first]),
      async () => {
        if (change === "revoke") await x.owner.projects.revoke(x.targetProject, f.bob);
        else if (change === "move")
          await x.owner.tasks.move(x.second, x.targetProject, x.destination, null);
        else await x.owner.tasks.setArchived(x.second, true);
      },
    );
    expect(error).toBeInstanceOf(change === "move" ? ConflictError : ValidationError);
    expect(await x.read()).toEqual(before);
    expect((await x.owner.tasks.get(x.source)).title).toBe("Original");
  });

test("clearing a link rechecks the removed target after waiting for the old row", async () => {
  const x = await fixture();
  const before = await x.write(0, [x.first]);
  const error = await race(
    x.source,
    "links",
    () =>
      x.editor.relations.patch({
        objectKey: "task",
        entityId: x.source,
        expectedSchemaVersion: before.schemaVersion,
        expectedVersion: before.version,
        expectedValues: { [x.fieldId]: [x.first] },
        clear: [x.fieldId],
      }),
    async () => {
      await x.owner.projects.revoke(x.targetProject, f.bob);
    },
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(await x.read()).toEqual(before);
});

test("a disabled person cannot be added while the People edit waits for the schema", async () => {
  const x = await fixture();
  const fieldId = crypto.randomUUID();
  const { schemaVersion } = await x.owner.relations.create({
    objectKey: "task",
    expectedSchemaVersion: 1,
    field: { id: fieldId, name: "Reviewers", type: "actor", multiple: true },
  });
  const before = await x.read();
  const error = await race(
    x.source,
    "schema",
    () =>
      x.owner.relations.patch({
        objectKey: "task",
        entityId: x.source,
        expectedSchemaVersion: schemaVersion,
        expectedVersion: 0,
        expectedValues: { [fieldId]: [] },
        set: { [fieldId]: [f.bob] },
      }),
    async () => {
      await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
    },
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(await x.read()).toEqual(before);
});

test("expected values cannot confirm a hidden ID, and stale no-op selections still conflict", async () => {
  const x = await fixture();
  const saved = await x.write(0, [x.first]);
  await x.owner.projects.revoke(x.targetProject, f.bob);
  const clear = (expected: string[], expectedVersion = saved.version) =>
    x.editor.relations.patch({
      objectKey: "task",
      entityId: x.source,
      expectedSchemaVersion: saved.schemaVersion,
      expectedVersion,
      expectedValues: { [x.fieldId]: expected },
      clear: [x.fieldId],
    });
  for (const expected of [[x.first], [x.second], []]) {
    const error = await rejection(clear(expected));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toBe("A referenced record is unavailable.");
  }
  await x.owner.projects.share(x.targetProject, f.bob, "view");
  const conflict = await rejection(x.write(saved.version, [x.first], []));
  expect(conflict).toBeInstanceOf(ConflictError);
  expect(conflict.message).toBe("The extension values changed. Reload them and try again.");
  expect(await x.read()).toEqual(saved);
  const cleared = await clear([x.first]);
  expect(await rejection(clear([x.first], cleared.version))).toBeInstanceOf(ConflictError);
});

test("retaining an archived target permits removing another link but never adding the archived target back", async () => {
  const x = await fixture();
  await x.write(0, [x.first, x.second]);
  await x.owner.tasks.setArchived(x.first, true);
  const kept = await x.write(1, [x.first], [x.first, x.second]);
  expect(kept.values[x.fieldId]).toEqual([
    { entityId: x.first, entityType: "task", title: "First" },
  ]);
  await x.editor.tasks.update(x.source, { variantExtensions: x.patch(2, [x.second]) });
  expect(await rejection(x.write(3, [x.first, x.second], [x.second]))).toBeInstanceOf(
    ValidationError,
  );
  expect((await x.read()).version).toBe(3);
});
