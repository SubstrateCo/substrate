import { columnDefinition, type ObjectFieldDefinition } from "@substrate/contracts/objects/fields";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import type { ExtensionObjectKey } from "../../../core/objects/extensions/definition";
import { fieldColumnName, workspaceSchemaName } from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { objectsRepository } from "../discovery";
import { changeObjectFieldAvailability } from "../field-availability";
import { readFieldManagement } from "../field-management";
import { publishVariantCatalog } from "../variants/catalog";
import { provisionExtensionFields } from "./catalog";
import { lookupTargets } from "./lookup-definitions";
import { patchObjectExtensions, queryObjectExtensions, readObjectExtensions } from "./repository";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
const field = (type: string, extra = {}) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name: type, type, ...extra });
const lookup = (referenceFieldId: string, targetFieldId: string) =>
  field("lookup", { referenceFieldId, targetFieldId, name: "Private lookup" });
const provision = (
  objectKey: ExtensionObjectKey,
  fields: ObjectFieldDefinition[],
  owner = "workspace",
) => provisionExtensionFields(ctx(), { objectKey, owner, expectedSchemaVersion: 0, fields });
const set = (
  objectKey: ExtensionObjectKey,
  entityId: string,
  values: Record<string, string[] | string | number | boolean>,
) =>
  patchObjectExtensions(ctx(), {
    objectKey,
    entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: values,
  });

test("lookups use live ordered values, preserve duplicates and nulls, and never store a column", async () => {
  const { companies, contacts } = f.forActor(f.alice);
  const relation = field("record", { types: ["company"], multiple: true });
  const domain = lookup(relation.id, "domain");
  const amount = field("number");
  const total = lookup(relation.id, amount.id);
  await provision("company", [amount]);
  await provision("contact", [relation, domain, total]);
  const a = await companies.createCompany({ name: "A", domain: "a.test" });
  const b = await companies.createCompany({ name: "B" });
  const c = await companies.createCompany({ name: "C", domain: "a.test" });
  await set("company", c.entityId, { [amount.id]: 0 });
  const { entityId } = await contacts.createContact({ displayName: "Buyer" });
  const ids = [c.entityId, b.entityId, a.entityId];
  const saved = await set("contact", entityId, { [relation.id]: ids });
  expect(saved.values[domain.id]).toEqual({ type: "lookup", values: ["a.test", null, "a.test"] });
  expect(saved.values[total.id]).toEqual({ type: "lookup", values: [0, null, null] });
  await companies.updateCompany(c.entityId, { domain: "new.test" });
  const source = { objectKey: "contact" as const, entityId };
  expect((await readObjectExtensions(ctx(), { ...source, fieldIds: [domain.id] })).values).toEqual({
    [domain.id]: { type: "lookup", values: ["new.test", null, "a.test"] },
  });
  expect(
    await f.db.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema = ${workspaceSchemaName(ctx().scope)} AND table_name = 'contacts'
    AND column_name = ${fieldColumnName(domain.id)}`),
  ).toHaveLength(0);
  for (const change of [{ set: { [domain.id]: "fake" } }, { clear: [domain.id] }]) {
    expect(
      await rejection(
        patchObjectExtensions(ctx(), {
          ...source,
          ...change,
          expectedSchemaVersion: 1,
          expectedVersion: 1,
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  }
  const page = async () => {
    const { db, queries } = recordQueries();
    const result = await queryObjectExtensions(new RepositoryContext(db, ctx().scope), {
      objectKey: "contact",
      expectedSchemaVersion: 1,
      fieldIds: [domain.id, total.id],
    });
    for (const row of result.records) expect(row.values[total.id]).toEqual(saved.values[total.id]);
    return { count: queries.length, rows: result.records.length };
  };
  const first = await page();
  for (const displayName of ["Second", "Third"]) {
    const contact = await contacts.createContact({ displayName });
    await set("contact", contact.entityId, { [relation.id]: ids });
  }
  expect(await page()).toEqual({ count: first.count, rows: 3 });
});

test("revocation and app restrictions omit unavailable targets without placeholder counts or titles", async () => {
  const { companies, projects, permissions } = f.forActor(f.alice);
  const relation = field("record", { types: ["project"], multiple: true });
  const name = lookup(relation.id, "name");
  const schema = await provision("company", [relation, name]);
  const a = await projects.create({ name: "Public" });
  const b = await projects.create({ name: "Secret" });
  const { entityId } = await companies.createCompany({ name: "Customer" });
  await set("company", entityId, { [relation.id]: [b.entityId, a.entityId] });
  const read = async (reader = ctx(f.bob)) =>
    (await readObjectExtensions(reader, { objectKey: "company", entityId, fieldIds: [name.id] }))
      .values;
  const grant = { entityId: b.entityId, actorEntityId: f.bob };
  await permissions.grant({ ...grant, level: "view" });
  await permissions.grant({ ...grant, entityId: a.entityId, level: "view" });
  expect(await read()).toEqual({ [name.id]: { type: "lookup", values: ["Secret", "Public"] } });
  await permissions.revoke(grant);
  expect(await read()).toEqual({ [name.id]: { type: "lookup", values: ["Public"] } });
  const restricted = new RepositoryContext(f.db, { ...ctx().scope, disabledApps: ["tasks"] });
  expect(await read(restricted)).toEqual({});
  expect(await lookupTargets(restricted, schema)).toEqual([]);
  const metadata = await objectsRepository(restricted).get({ kind: "builtin", key: "company" });
  expect(metadata.fields.some(({ id }) => id === name.id)).toBeFalse();
  expect(
    await rejection(readObjectExtensions(ctx(f.outsider), { objectKey: "company", entityId })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("retiring either dependency hides lookup values and metadata until restoration", async () => {
  const { contacts, companies } = f.forActor(f.alice);
  const relation = field("record", { types: ["company"] });
  const summary = lookup(relation.id, "summary");
  const schema = await provision("contact", [relation, summary]);
  const company = await companies.createCompany({ name: "Account", summary: "Private" });
  const { entityId } = await contacts.createContact({ displayName: "Buyer" });
  await set("contact", entityId, { [relation.id]: [company.entityId] });
  const read = async () =>
    (await readObjectExtensions(ctx(), { objectKey: "contact", entityId })).values;
  for (const [objectKey, fieldId, version] of [
    ["company", "summary", 0],
    ["contact", relation.id, 1],
  ] as const) {
    await changeObjectFieldAvailability(ctx(), {
      objectKey,
      fieldId,
      action: "retire",
      expectedSchemaVersion: version,
    });
    expect((await read())[summary.id]).toBeUndefined();
    const choices = await lookupTargets(ctx(), schema);
    if (objectKey === "contact") expect(choices).toEqual([]);
    else expect(choices[0]!.fields.some(({ id }) => id === "summary")).toBeFalse();
    const metadata = await objectsRepository(ctx()).get({ kind: "builtin", key: "contact" });
    const management = await readFieldManagement(ctx(), { objectKey: "contact" });
    for (const result of [metadata, management]) {
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(summary.id);
      expect(serialized).not.toContain("Private lookup");
    }
    await changeObjectFieldAvailability(ctx(), {
      objectKey,
      fieldId,
      action: "restore",
      expectedSchemaVersion: version + 1,
    });
    expect((await read())[summary.id]).toEqual({ type: "lookup", values: ["Private"] });
  }
});

test("project links survive a move and permission changes without losing reviewed order or People", async () => {
  const owner = f.forActor(f.alice);
  const editor = f.forActor(f.bob).relations;
  const home = await owner.projects.create({ name: "Team" });
  const away = await owner.projects.create({ name: "Other" });
  const restricted = await owner.projects.create({ name: "Restricted" });
  for (const project of [home, away]) await owner.projects.share(project.entityId, f.bob, "edit");
  const grant = { entityId: restricted.entityId, actorEntityId: f.bob };
  await owner.permissions.grant({ ...grant, level: "view" });
  const create = (projectEntityId: string, title: string) =>
    owner.tasks.create({ projectEntityId, title });
  const source = await create(home.entityId, "Source");
  const a = await create(home.entityId, "Open");
  const b = await create(restricted.entityId, "Secret");
  const key = { objectKey: "task" as const, entityId: source.entityId };
  const links = field("record", { types: ["task"], multiple: true });
  const people = field("record", { name: "Reviewers", types: ["actor"], multiple: true });
  const titles = lookup(links.id, "title");
  await provision("task", [links, people, titles], `project-task:${home.entityId}`);
  const selection = (tasks: string[], reviewers: string[]) => ({
    [links.id]: tasks,
    [people.id]: reviewers,
  });
  const first = selection([a.entityId, b.entityId], [f.alice, f.bob]);
  const reversed = selection([b.entityId, a.entityId], [f.bob, f.alice]);
  const patch = { ...key, expectedSchemaVersion: 1, expectedVersion: 0 };
  const saved = await editor.patch({ ...patch, expectedValues: selection([], []), set: first });
  const reordered = await editor.patch({
    ...patch,
    expectedVersion: saved.version,
    expectedValues: first,
    set: reversed,
  });
  expect(reordered.values[titles.id]).toEqual({ type: "lookup", values: ["Secret", "Open"] });
  const reviewers = reordered.values[people.id]!;
  expect(reviewers).toMatchObject([{ entityId: f.bob }, { entityId: f.alice }]);
  const clear = { ...patch, expectedValues: reversed, clear: [links.id, people.id] };
  expect(
    await rejection(editor.patch({ ...clear, expectedVersion: saved.version })),
  ).toBeInstanceOf(ConflictError);
  expect(await editor.get(key)).toEqual(reordered);

  await owner.permissions.revoke(grant);
  await owner.tasks.update(b.entityId, { title: "Revised secret" });
  const visible = await editor.get(key);
  expect(visible).toEqual({
    ...reordered,
    values: {
      [links.id]: [{ entityId: a.entityId, entityType: "task", title: "Open" }],
      [titles.id]: { type: "lookup", values: ["Open"] },
      [people.id]: reviewers,
    },
  });
  const partial = {
    ...clear,
    expectedVersion: visible.version,
    expectedValues: selection([a.entityId], [f.bob, f.alice]),
  };
  expect(await rejection(editor.patch(partial))).toBeInstanceOf(ValidationError);
  await owner.permissions.grant({ ...grant, level: "view" });
  expect(await rejection(editor.patch(partial))).toBeInstanceOf(ConflictError);
  const restored = await editor.get(key);
  expect(restored).toEqual({
    ...reordered,
    values: {
      ...reordered.values,
      [links.id]: [
        { entityId: b.entityId, entityType: "task", title: "Revised secret" },
        { entityId: a.entityId, entityType: "task", title: "Open" },
      ],
      [titles.id]: { type: "lookup", values: ["Revised secret", "Open"] },
    },
  });

  const scope = { objectKey: key.objectKey, projectEntityId: home.entityId, fieldId: links.id };
  await changeObjectFieldAvailability(ctx(), {
    ...scope,
    action: "retire",
    expectedSchemaVersion: 1,
  });
  const retired = await editor.get(key);
  expect(retired.fields.map((item) => item.id)).toEqual([people.id]);
  expect(retired.values).toEqual({ [people.id]: reviewers });
  await owner.tasks.move(source.entityId, home.entityId, away.entityId, null);
  await changeObjectFieldAvailability(ctx(), {
    ...scope,
    action: "restore",
    expectedSchemaVersion: 2,
  });
  const moved = await editor.get(key);
  expect(moved).toEqual({ fields: [], values: {}, schemaVersion: 3, version: restored.version });
  const current = {
    ...clear,
    expectedSchemaVersion: moved.schemaVersion,
    expectedVersion: moved.version,
  };
  expect(await rejection(editor.patch(current))).toBeInstanceOf(ValidationError);
  await owner.tasks.move(source.entityId, away.entityId, home.entityId, null);
  expect(await editor.get(key)).toEqual({ ...restored, schemaVersion: 3 });
  const replacement = selection([a.entityId], [f.alice]);
  const replaced = await editor.patch({
    ...patch,
    expectedSchemaVersion: 3,
    expectedVersion: restored.version,
    expectedValues: reversed,
    set: replacement,
  });
  expect(replaced.values[titles.id]).toEqual({ type: "lookup", values: ["Open"] });
  await editor.patch({
    ...current,
    expectedValues: replacement,
    expectedVersion: replaced.version,
  });
  expect((await owner.relations.get(key)).values).toEqual({
    [titles.id]: { type: "lookup", values: [] },
  });
});

test("a moved task cannot expose a retained project field or its former relation", async () => {
  const { tasks, projects } = f.forActor(f.alice);
  const a = await projects.create({ name: "A" });
  const b = await projects.create({ name: "B" });
  const create = (title: string) => tasks.create({ title, projectEntityId: a.entityId });
  const source = await create("Source");
  const target = await create("Target");
  const relation = field("record", { types: ["task"] });
  const secret = field("checkbox");
  const flag = lookup(relation.id, secret.id);
  const schema = await provision("task", [relation, secret, flag], `project-task:${a.entityId}`);
  expect(await lookupTargets(ctx(), schema)).toEqual([]);
  expect(await lookupTargets(ctx(), schema, b.entityId)).toEqual([]);
  expect(await rejection(lookupTargets(ctx(f.bob), schema, a.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  const [choices] = await lookupTargets(ctx(), schema, a.entityId);
  expect(choices!.referenceFieldId).toBe(relation.id);
  expect(choices!.fields).toContainEqual({ id: secret.id, label: secret.name });
  expect(choices!.fields.some(({ id }) => id === flag.id || id === relation.id)).toBeFalse();
  await set("task", target.entityId, { [secret.id]: false });
  await set("task", source.entityId, { [relation.id]: [target.entityId] });
  const read = async () =>
    (await readObjectExtensions(ctx(), { objectKey: "task", entityId: source.entityId })).values;
  expect((await read())[flag.id]).toEqual({ type: "lookup", values: [false] });
  await tasks.move(target.entityId, a.entityId, b.entityId, null);
  expect((await read())[flag.id]).toBeUndefined();
  await tasks.move(source.entityId, a.entityId, b.entityId, null);
  expect(await read()).toEqual({});
});

test("a task type hiding a retained relation or target value hides the lookup", async () => {
  const { tasks, projects } = f.forActor(f.alice);
  const a = await projects.create({ name: "Source" });
  const b = await projects.create({ name: "Target" });
  const source = await tasks.create({ title: "Source", projectEntityId: a.entityId });
  const target = await tasks.create({ title: "Target", projectEntityId: b.entityId });
  const relation = field("record", { types: ["task"] });
  const secret = field("text");
  const value = lookup(relation.id, secret.id);
  const title = lookup(relation.id, "title");
  await provision("task", [relation, secret, value, title]);
  await set("task", target.entityId, { [secret.id]: "Secret" });
  await set("task", source.entityId, { [relation.id]: [target.entityId] });
  const read = async () =>
    (
      await readObjectExtensions(ctx(), {
        objectKey: "task",
        entityId: source.entityId,
        fieldIds: [title.id, value.id],
      })
    ).values;
  const hide = async (scopeId: string, fieldId: string) => {
    const { catalog } = standardTaskConfiguration(scopeId);
    catalog.variants.push({ id: crypto.randomUUID(), name: "Other", fields: [{ fieldId }] });
    await publishVariantCatalog(ctx(), { objectKey: "task", scopeId }, 0, catalog);
  };
  expect((await read())[value.id]).toEqual({ type: "lookup", values: ["Secret"] });
  await hide(b.entityId, secret.id);
  expect(await read()).toEqual({ [title.id]: { type: "lookup", values: ["Target"] } });
  await hide(a.entityId, relation.id);
  expect(await read()).toEqual({});
});

test("editor choices and creation recheck the target catalog after retirement", async () => {
  const relation = field("record", { types: ["company"] });
  const secret = field("text", { name: "Hidden target label" });
  await provision("company", [secret]);
  const schema = await provision("contact", [relation]);
  expect((await lookupTargets(ctx(), schema))[0]!.fields).toContainEqual({
    id: secret.id,
    label: secret.name,
  });
  await changeObjectFieldAvailability(ctx(), {
    objectKey: "company",
    fieldId: secret.id,
    action: "retire",
    expectedSchemaVersion: 1,
  });
  const choices = JSON.stringify(await lookupTargets(ctx(), schema));
  expect(choices).not.toContain(secret.id);
  expect(choices).not.toContain(secret.name);
  expect(
    await rejection(
      provisionExtensionFields(ctx(), {
        objectKey: "contact",
        owner: "workspace",
        expectedSchemaVersion: 1,
        fields: [relation, lookup(relation.id, secret.id)],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("definitions reject unknown, non-scalar, chained, cyclic and out-of-scope dependencies", async () => {
  const relation = field("record", { types: ["task"] });
  const tags = field("multi_select", { options: [] });
  const title = lookup(relation.id, "title");
  const cycle = crypto.randomUUID();
  const project = await f.forActor(f.alice).projects.create({ name: "Private" });
  const hidden = field("text");
  await provision("task", [hidden], `project-task:${project.entityId}`);
  const bad = [
    [relation, { ...lookup(relation.id, cycle), id: cycle }],
    [relation, lookup(relation.id, hidden.id)],
    [relation, lookup(relation.id, "title; SELECT 1")],
    [relation, lookup(relation.id, "projectEntityId")],
    [relation, title, lookup(relation.id, title.id)],
    [relation, tags, lookup(relation.id, tags.id)],
    [relation, lookup(relation.id, relation.id)],
    [relation, lookup(crypto.randomUUID(), "title")],
  ];
  for (const types of [["company", "task"], ["actor"], ["file"]]) {
    const ref = field("record", { types });
    bad.push([ref, lookup(ref.id, "name")]);
  }
  for (const fields of bad) {
    expect(
      await rejection(
        provisionExtensionFields(ctx(), {
          objectKey: "task",
          owner: "workspace",
          fields,
          expectedSchemaVersion: 1,
        }),
      ),
    ).toBeInstanceOf(ValidationError);
  }
});
