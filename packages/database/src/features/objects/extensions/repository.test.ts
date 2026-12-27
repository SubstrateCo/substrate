import { columnDefinition, type ObjectFieldDefinition } from "@substrate/contracts/objects/fields";

import { organizationApps } from "../../../core/apps/schema";
import { entities } from "../../../core/entities/schema";
import {
  extensionObjectKeys,
  type ExtensionObjectKey,
} from "../../../core/objects/extensions/definition";
import {
  objectExtensionFields,
  objectExtensionReferences,
  objectExtensionValues,
} from "../../../core/objects/extensions/schema";
import { fieldColumnName } from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
  postgresErrorCode,
} from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { companiesRepository } from "../../contacts/companies";
import { workspaceProjects } from "../../projects/schema";
import { provisionExtensionFields, readExtensionSchema } from "./catalog";
import {
  extensionBacklinks,
  patchObjectExtensions,
  queryObjectExtensions,
  readObjectExtensions,
} from "./repository";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });
const field = (type = "text", extra = {}) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name: type, type, ...extra });
const provision = (
  key: ExtensionObjectKey,
  fields: ObjectFieldDefinition[],
  expectedSchemaVersion = 0,
) =>
  provisionExtensionFields(ctx(), {
    objectKey: key,
    owner: "workspace",
    fields,
    expectedSchemaVersion,
  });

test("public exact extension fields persist the same discriminator used by reference writes", async () => {
  const row = await recordFixtures.table_row(ctx());
  const access = await ctx().requireAccess(row.entityId, "view", { type: "table_row" });
  const reference = field("record", {
    types: ["table_row"],
    targetTableId: access.entity.accessEntityId,
    multiple: true,
  });
  const company = await recordFixtures.company(ctx());
  await provision("company", [reference]);
  const result = await patchObjectExtensions(ctx(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [reference.id]: [row.entityId] },
  });
  expect(result.values[reference.id]).toEqual([
    { entityType: "table_row", entityId: row.entityId, title: row.title },
  ]);
  const [storedField] = await f.db
    .select()
    .from(objectExtensionFields)
    .where(eq(objectExtensionFields.fieldId, reference.id));
  const [storedReference] = await f.db
    .select()
    .from(objectExtensionReferences)
    .where(eq(objectExtensionReferences.fieldId, reference.id));
  expect(storedField!.kind).toBe(`record:${access.entity.accessEntityId}`);
  expect(storedReference).toMatchObject({
    kind: storedField!.kind,
    referencedEntityId: row.entityId,
    referencedTableEntityId: access.entity.accessEntityId,
    referencedEntityType: "table_row",
  });
  // The table itself shares the row's access container, but is not a row.
  expect(
    await rejection(
      f.db
        .update(objectExtensionReferences)
        .set({ referencedEntityId: access.entity.accessEntityId })
        .where(eq(objectExtensionReferences.fieldId, reference.id)),
    ),
  ).toMatchObject({ cause: { code: "23503", constraint_name: "obj_ext_refs_target_type_fk" } });
});

test("every supported built-in stores extensions on its existing entity", async () => {
  const text = field();
  const made: { objectKey: ExtensionObjectKey; entityId: string }[] = [];
  for (const objectKey of extensionObjectKeys) {
    const record = await recordFixtures[objectKey](ctx());
    made.push({ objectKey, entityId: record.entityId });
    await provision(objectKey, [text]);
    const result = await patchObjectExtensions(ctx(), {
      objectKey,
      entityId: record.entityId,
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [text.id]: objectKey },
    });
    expect(result.values).toEqual({ [text.id]: objectKey });
    expect(result.version).toBe(1);
  }
  for (const record of made) {
    expect((await readObjectExtensions(ctx(), record)).values).toEqual({
      [text.id]: record.objectKey,
    });
  }
  const shared = await f.db.select().from(objectExtensionValues);
  expect(shared.map((row) => row.objectKey).sort()).toEqual(["calendar_event", "file"]);
  for (const row of shared) {
    expect(row.values).toEqual({ [text.id]: row.objectKey });
  }
});

test("workspace option filters preserve case, selection order and empty arrays", async () => {
  const lower = "abcdefab-1234-4567-8901-abcdefabcdef";
  const upper = lower.toUpperCase();
  const options = [
    { id: lower, name: "Lower" },
    { id: upper, name: "Upper" },
  ];
  const choice = field("select", { options });
  const tags = field("multi_select", { options });
  await provision("project", [choice, tags]);
  const create = async (selected: string, ordered: string[]) => {
    const { entityId } = await recordFixtures.project(ctx());
    await patchObjectExtensions(ctx(), {
      objectKey: "project",
      entityId,
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [choice.id]: selected, [tags.id]: ordered },
    });
    return entityId;
  };
  const first = await create(upper, [upper, lower]);
  const reversed = await create(lower, [lower, upper]);
  const empty = await create(lower, []);
  const matches = async (fieldId: string, operator: "eq" | "neq", value: string | string[]) => {
    const page = await queryObjectExtensions(ctx(), {
      objectKey: "project",
      expectedSchemaVersion: 1,
      filters: [{ fieldId, operator, value }],
    });
    return page.records.map((row) => row.entityId).sort();
  };
  expect(await matches(choice.id, "eq", upper)).toEqual([first]);
  expect(await matches(choice.id, "neq", upper)).toEqual([reversed, empty].sort());
  expect(await matches(tags.id, "eq", [upper, lower])).toEqual([first]);
  expect(await matches(tags.id, "neq", [upper, lower])).toEqual([reversed, empty].sort());
  expect(await matches(tags.id, "eq", [lower, upper])).toEqual([reversed]);
  expect(await matches(tags.id, "eq", [])).toEqual([empty]);
  expect(await matches(tags.id, "neq", [])).toEqual([first, reversed].sort());
});

test("project scalars survive rename and reference-only writes with an empty shared FK parent", async () => {
  const project = await recordFixtures.project(ctx());
  const target = await recordFixtures.project(ctx());
  const option = crypto.randomUUID();
  const tags = field("multi_select", { options: [{ id: option, name: "First" }] });
  const reference = field("record", { types: ["project"], multiple: false });
  await provision("project", [tags, reference]);
  const base = { objectKey: "project" as const, entityId: project.entityId };
  await patchObjectExtensions(ctx(), {
    ...base,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [tags.id]: [option] },
  });
  expect(await f.db.select().from(objectExtensionValues)).toEqual([]);
  await provision("project", [{ ...tags, name: "Renamed" }, reference], 1);
  await patchObjectExtensions(ctx(), {
    ...base,
    expectedSchemaVersion: 2,
    expectedVersion: 1,
    set: { [reference.id]: [target.entityId] },
  });
  const projects = workspaceProjects(f.orgA);
  expect(
    await f.db
      .select({
        tags: sql`${sql.identifier(fieldColumnName(tags.id))}`,
        version: sql`extension_version`,
      })
      .from(projects)
      .where(eq(projects.entityId, project.entityId)),
  ).toEqual([{ tags: [option], version: 2 }]);
  expect(await f.db.select().from(objectExtensionValues)).toMatchObject([{ ...base, values: {} }]);
  const page = await queryObjectExtensions(ctx(), {
    objectKey: "project",
    expectedSchemaVersion: 2,
    filters: [{ fieldId: tags.id, operator: "eq", value: [option] }],
  });
  expect(page.records).toMatchObject([
    {
      entityId: project.entityId,
      version: 2,
      values: { [tags.id]: [option], [reference.id]: [{ entityId: target.entityId }] },
    },
  ]);
  expect(
    await rejection(
      patchObjectExtensions(ctx(), {
        ...base,
        expectedSchemaVersion: 2,
        expectedVersion: 2,
        set: { [reference.id]: [crypto.randomUUID()] },
        clear: [tags.id],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await readObjectExtensions(ctx(), base)).toMatchObject(page.records[0]!);
});

test("native company saves and owner refresh preserve extensions with optional apps off", async () => {
  await f.db.update(organizationApps).set({ enabled: false });
  const company = await recordFixtures.company(ctx());
  const text = field();
  await provision("company", [text]);
  await patchObjectExtensions(ctx(f.bob), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [text.id]: "North" },
  });
  const saved = await companiesRepository(ctx()).updateCompany(company.entityId, {
    name: "Renamed",
  });
  expect(Object.hasOwn(saved, "values")).toBe(false);
  await provision("company", [{ ...text, name: "Area" }], 1);
  expect(
    await readObjectExtensions(ctx(), {
      objectKey: "company",
      entityId: company.entityId,
    }),
  ).toMatchObject({ schemaVersion: 2, version: 1, values: { [text.id]: "North" } });
  const page = await queryObjectExtensions(ctx(), {
    objectKey: "company",
    expectedSchemaVersion: 2,
    filters: [{ fieldId: text.id, operator: "eq", value: "North" }],
  });
  expect(page.records.map((row) => row.entityId)).toEqual([company.entityId]);
  expect(
    await rejection(
      queryObjectExtensions(ctx(), {
        objectKey: "company",
        expectedSchemaVersion: 1,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
});

test("record revisions reject stale patches and no-op patches retain the revision", async () => {
  const company = await recordFixtures.company(ctx());
  const text = field();
  const score = field("number");
  await provision("company", [text, score]);
  const patch = {
    objectKey: "company" as const,
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [text.id]: "North" },
  };
  await patchObjectExtensions(ctx(), patch);
  expect(await rejection(patchObjectExtensions(ctx(), patch))).toBeInstanceOf(ConflictError);
  expect((await patchObjectExtensions(ctx(), { ...patch, expectedVersion: 1 })).version).toBe(1);
  const updated = await patchObjectExtensions(ctx(), {
    ...patch,
    expectedVersion: 1,
    set: { [score.id]: 0 },
  });
  expect(updated.values).toEqual({ [text.id]: "North", [score.id]: 0 });
  expect(updated.version).toBe(2);
});

test("provisioning needs a human admin and extension access stays organization scoped", async () => {
  const text = field();
  expect(
    await rejection(
      provisionExtensionFields(ctx(f.bob), {
        objectKey: "company",
        owner: "workspace",
        fields: [text],
        expectedSchemaVersion: 0,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const company = await recordFixtures.company(ctx());
  await provision("company", [text]);
  expect(
    await rejection(
      patchObjectExtensions(ctx(f.outsider, f.orgB), {
        objectKey: "company",
        entityId: company.entityId,
        expectedSchemaVersion: 1,
        expectedVersion: 0,
        set: { [text.id]: "Foreign" },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await readExtensionSchema(ctx(f.outsider, f.orgB), "company")).revision).toBe(0);
});

test("references use join rows, hide private titles, and roll back invalid scalar/reference patches", async () => {
  const company = await recordFixtures.company(ctx());
  const project = await recordFixtures.project(ctx());
  const text = field();
  const reference = field("record", { types: ["project"], multiple: false });
  await provision("company", [text, reference]);
  const base = {
    objectKey: "company" as const,
    entityId: company.entityId,
    expectedSchemaVersion: 1,
  };
  await patchObjectExtensions(ctx(), {
    ...base,
    expectedVersion: 0,
    set: { [text.id]: "North", [reference.id]: [project.entityId] },
  });
  expect(await f.db.select().from(objectExtensionValues)).toMatchObject([
    { entityId: company.entityId, objectKey: "company", values: {}, version: 0 },
  ]);
  expect((await readObjectExtensions(ctx(f.bob), base)).values[reference.id]).toEqual([
    { entityId: project.entityId, entityType: "project", title: null },
  ]);
  expect(
    await rejection(
      readObjectExtensions(ctx(f.bob), {
        objectKey: "project",
        entityId: project.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await extensionBacklinks(ctx(), project.entityId)).toContainEqual({
    entityId: company.entityId,
    objectKey: "company",
    fieldId: reference.id,
  });
  const invalid = await rejection(
    patchObjectExtensions(ctx(), {
      ...base,
      expectedVersion: 1,
      set: { [text.id]: "Changed", [reference.id]: [company.entityId] },
    }),
  );
  expect(invalid).toBeInstanceOf(ValidationError);
  expect((await readObjectExtensions(ctx(), base)).values[text.id]).toBe("North");
  expect((await f.db.select().from(objectExtensionReferences))[0]!.referencedEntityId).toBe(
    project.entityId,
  );
  // A hidden reference may stay when its source is edited.
  expect(
    (
      await patchObjectExtensions(ctx(f.bob), {
        ...base,
        expectedVersion: 1,
        set: { [text.id]: "South", [reference.id]: [project.entityId] },
      })
    ).version,
  ).toBe(2);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "tasks"));
  expect((await readObjectExtensions(ctx(f.bob), base)).values[reference.id]).toBeUndefined();
});

test("archive and disabled-app checks also apply to internal extension operations", async () => {
  const project = await recordFixtures.project(ctx());
  const text = field();
  await provision("project", [text]);
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(and(eq(entities.organizationId, f.orgA), eq(entities.entityId, project.entityId)));
  expect(
    await rejection(
      patchObjectExtensions(ctx(), {
        objectKey: "project",
        entityId: project.entityId,
        expectedSchemaVersion: 1,
        expectedVersion: 0,
        set: { [text.id]: "Blocked" },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "tasks"));
  expect(
    await rejection(
      queryObjectExtensions(ctx(), {
        objectKey: "project",
        expectedSchemaVersion: 1,
      }),
    ),
  ).toBeInstanceOf(AppDisabledError);
});

test("database keys reject a wrong source type, scalar reference field, and foreign target", async () => {
  const company = await recordFixtures.company(ctx());
  const otherCompany = await recordFixtures.company(ctx());
  const contact = await recordFixtures.contact(ctx());
  const text = field();
  const reference = field("record", { types: ["contact"], multiple: false });
  await provision("company", [text, reference]);
  await provision("contact", [text]);
  await patchObjectExtensions(ctx(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [text.id]: "North", [reference.id]: [contact.entityId] },
  });
  const wrongType = await rejection(
    f.db.insert(objectExtensionValues).values({
      organizationId: f.orgA,
      objectKey: "contact",
      entityId: otherCompany.entityId,
    }),
  );
  expect(postgresErrorCode(wrongType)).toBe("23503");
  const invalidField = await rejection(
    f.db.insert(objectExtensionReferences).values({
      organizationId: f.orgA,
      objectKey: "company",
      entityId: company.entityId,
      fieldId: text.id,
      referencedEntityId: company.entityId,
      position: 0,
    }),
  );
  expect(postgresErrorCode(invalidField)).toBe("23503");
  const foreignTarget = await rejection(
    f.db.insert(objectExtensionReferences).values({
      organizationId: f.orgA,
      objectKey: "company",
      entityId: company.entityId,
      fieldId: reference.id,
      referencedEntityId: f.outsider,
      position: 0,
    }),
  );
  expect(postgresErrorCode(foreignTarget)).toBe("23503");
});

test("competing extension edits have one winner and do not merge stale scalar patches", async () => {
  const company = await recordFixtures.company(ctx());
  const text = field();
  await provision("company", [text]);
  const input = {
    objectKey: "company" as const,
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
  };
  const results = await Promise.allSettled([
    patchObjectExtensions(ctx(), { ...input, set: { [text.id]: "First" } }),
    patchObjectExtensions(ctx(), { ...input, set: { [text.id]: "Second" } }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(
    results.filter(
      (result) => result.status === "rejected" && result.reason instanceof ConflictError,
    ),
  ).toHaveLength(1);
  const saved = await readObjectExtensions(ctx(), input);
  expect(saved.version).toBe(1);
  expect(["First", "Second"].some((value) => value === saved.values[text.id])).toBe(true);
});
