import { columnDefinition } from "@substrate/contracts/tables/input";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { activeExtensionSchema } from "../../core/objects/extensions/definition";
import {
  objectExtensionReferences,
  objectExtensionValues,
} from "../../core/objects/extensions/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { provisionExtensionFields, readExtensionSchema } from "./extensions/catalog";
import { patchObjectExtensions } from "./extensions/repository";
import { changeObjectFieldAvailability } from "./field-availability";
import { publishVariantCatalog } from "./variants/catalog";
import { expect, test } from "bun:test";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });
const retire = { action: "retire", expectedSchemaVersion: 0 } as const;

test("primary IDs are protected while native status and time fields can be retired and restored", async () => {
  for (const [objectKey, fieldId] of [
    ["task", "title"],
    ["project", "name"],
    ["company", "name"],
    ["contact", "displayName"],
  ] as const) {
    expect(
      await rejection(changeObjectFieldAvailability(ctx(), { ...retire, objectKey, fieldId })),
    ).toBeInstanceOf(ValidationError);
  }
  for (const [objectKey, fieldId] of [
    ["task", "status"],
    ["project", "description"],
    ["company", "website"],
    ["contact", "notes"],
    ["contact_interaction", "occurredAt"],
  ] as const) {
    const input = { ...retire, objectKey, fieldId };
    await changeObjectFieldAvailability(ctx(), input);
    expect((await readExtensionSchema(ctx(), objectKey)).retiredFieldIds).toEqual([fieldId]);
    expect(await rejection(changeObjectFieldAvailability(ctx(), input))).toBeInstanceOf(
      ConflictError,
    );
    expect((await readExtensionSchema(ctx(f.outsider, f.orgB), objectKey)).revision).toBe(0);
    const restored = await changeObjectFieldAvailability(ctx(), {
      ...input,
      action: "restore",
      expectedSchemaVersion: 1,
    });
    expect(restored.schemaVersion).toBe(2);
    expect((await readExtensionSchema(ctx(), objectKey)).retiredFieldIds).toEqual([]);
  }
});

test("unknown IDs, non-admins and other projects cannot change availability", async () => {
  const input = { ...retire, objectKey: "task" } as const;
  expect(
    await rejection(changeObjectFieldAvailability(ctx(f.bob), { ...input, fieldId: "priority" })),
  ).toBeInstanceOf(AccessDeniedError);
  const agent = await ownedAgent(f);
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(agent.actorId), { ...input, fieldId: "priority" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(changeObjectFieldAvailability(ctx(), { ...input, fieldId: "toString" })),
  ).toBeInstanceOf(ValidationError);
  const project = await f.forActor(f.bob).projects.create({ name: "Private" });
  const fieldId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: `project-task:${project.entityId}`,
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id: fieldId, type: "text", name: "Title" })],
  });
  const change = { ...input, fieldId, expectedSchemaVersion: 1 };
  expect(await rejection(changeObjectFieldAvailability(ctx(), change))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(), {
        ...change,
        projectEntityId: project.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await readExtensionSchema(ctx(), "task")).revision).toBe(1);
});

test("concurrent changes at the same revision cannot overwrite retired IDs", async () => {
  const input = { ...retire, objectKey: "company" } as const;
  await changeObjectFieldAvailability(ctx(), { ...input, fieldId: "domain" });
  const results = await Promise.allSettled(
    ["summary", "website"].map((fieldId) =>
      changeObjectFieldAvailability(ctx(), { ...input, fieldId, expectedSchemaVersion: 1 }),
    ),
  );
  const winner = results.find((result) => result.status === "fulfilled");
  expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(
    ConflictError,
  );
  expect(await readExtensionSchema(ctx(), "company")).toMatchObject({
    revision: 2,
    retiredFieldIds: ["domain", winner?.value.fieldId],
  });
});

test("retirement keeps extension IDs, scalar values and references through owner refresh", async () => {
  const company = await recordFixtures.company(ctx());
  const project = await recordFixtures.project(ctx());
  const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Name", type: "text" });
  const link = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Project",
    type: "record",
    types: ["project"],
    multiple: false,
  });
  const owner = { objectKey: "company", owner: "workspace" } as const;
  await provisionExtensionFields(ctx(), {
    ...owner,
    expectedSchemaVersion: 0,
    fields: [text, link],
  });
  await patchObjectExtensions(ctx(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [text.id]: "Original", [link.id]: [project.entityId] },
  });
  const change = {
    ...retire,
    objectKey: "company",
    fieldId: link.id,
    expectedSchemaVersion: 1,
  } as const;
  await changeObjectFieldAvailability(ctx(), change);
  const refresh = { ...owner, expectedSchemaVersion: 2 };
  expect(
    await rejection(provisionExtensionFields(ctx(), { ...refresh, fields: [text, link] })),
  ).toBeInstanceOf(ConflictError);
  const schema = await provisionExtensionFields(ctx(), { ...refresh, fields: [text] });
  expect(activeExtensionSchema(schema).fields.map((field) => field.definition.id)).toEqual([
    text.id,
  ]);
  expect(await f.db.select().from(objectExtensionReferences)).toMatchObject([
    { fieldId: link.id, referencedEntityId: project.entityId },
  ]);
  await changeObjectFieldAvailability(ctx(), {
    ...change,
    fieldId: text.id,
    expectedSchemaVersion: 3,
  });
  expect((await f.db.select().from(objectExtensionValues))[0]!.values).toEqual({
    [text.id]: "Original",
  });
  await changeObjectFieldAvailability(ctx(), {
    ...change,
    action: "restore",
    expectedSchemaVersion: 4,
  });
  const restored = activeExtensionSchema(await readExtensionSchema(ctx(), "company"));
  expect(restored.fields.map((field) => field.definition.id)).toEqual([link.id]);
});

test("a required workflow field blocks retirement and rolls back the schema revision", async () => {
  const project = await recordFixtures.project(ctx());
  const scope = { objectKey: "task", scopeId: project.entityId } as const;
  const fieldId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id: fieldId, name: "Reason", type: "text" })],
  });
  const { catalog } = standardTaskConfiguration(project.entityId);
  catalog.variants[0]!.fields.push({ fieldId });
  catalog.lifecycles[0]!.states[1]!.requiredFieldIds = [fieldId];
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(), {
        ...retire,
        objectKey: "task",
        fieldId,
        expectedSchemaVersion: 1,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(await readExtensionSchema(ctx(), "task")).toMatchObject({
    revision: 1,
    retiredFieldIds: [],
  });
});

test("an active subscription blocks retirement of its watched field", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Review priority.",
  });
  await bindObjectFields(ctx(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "priority", type: "select" }],
  });
  const schema = await readExtensionSchema(ctx(), "task");
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(), {
        ...retire,
        objectKey: "task",
        fieldId: "priority",
        expectedSchemaVersion: schema.revision,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await readExtensionSchema(ctx(), "task")).retiredFieldIds).toEqual([]);
});
