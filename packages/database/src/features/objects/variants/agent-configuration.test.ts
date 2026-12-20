import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import { createTable } from "@substrate/contracts/tables/input";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { organizationApps } from "../../../core/apps/schema";
import {
  objectExtensionFields,
  objectExtensionValues,
} from "../../../core/objects/extensions/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { readProjectTaskConfiguration } from "../../projects/task-configuration";
import { tablesRepository } from "../../tables/repository";
import {
  planAgentObjectConfiguration,
  publishAgentObjectConfiguration,
  readAgentObjectConfiguration,
} from "./agent-configuration";
import { dealVariantScope, publishVariantCatalog } from "./catalog";
import { objectVariantRecords } from "./schema";
import { expect, test } from "bun:test";

const f = setupDatabase();
const context = (actorEntityId: string) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });

function configuration(current: ProjectTaskConfiguration) {
  const {
    canEdit: _canEdit,
    extensionSchemaVersion: _schema,
    catalogRevision: _catalog,
    revision,
    ...input
  } = structuredClone(current);
  return { ...input, expectedRevision: revision };
}

async function setup() {
  const project = await f.forActor(f.alice).projects.create({ name: "Agent configuration" });
  const agent = await ownedAgent(f);
  const ctx = context(agent.actorId);
  const current = await readProjectTaskConfiguration(ctx, project.entityId);
  return { ctx, scope: { objectKey: "task" as const, scopeId: project.entityId }, current };
}

test("an owner agent can append private project fields without rewriting task data", async () => {
  const { ctx, scope, current } = await setup();
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: scope.scopeId,
    title: "Existing task",
  });
  const input = configuration(current);
  const fieldId = crypto.randomUUID();
  input.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  input.catalog.variants[0]!.fields.push({ fieldId });
  input.layouts[0]!.sections[0]!.items.push(fieldId);
  expect(current.canEdit).toBe(true);
  expect(await planAgentObjectConfiguration(ctx, { ...scope, configuration: input })).toMatchObject(
    { destructive: false, revision: 0 },
  );
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  expect(await readAgentObjectConfiguration(ctx, scope)).toMatchObject({
    fields: input.fields,
    revision: 2,
    canEdit: true,
  });
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  expect(await f.db.select().from(objectExtensionValues)).toHaveLength(0);
  expect(await f.forActor(f.alice).tasks.get(task.entityId)).toMatchObject(task);
});

test("agents cannot use human-only publication or their owner's missing management rights", async () => {
  const { ctx, scope, current } = await setup();
  expect(await rejection(publishVariantCatalog(ctx, scope, 0, current.catalog))).toBeInstanceOf(
    AccessDeniedError,
  );
  const agent = await ownedAgent(f, "bob", "Bob configuration");
  const bob = context(agent.actorId);
  const input = { ...scope, configuration: configuration(current) };
  expect(await rejection(publishAgentObjectConfiguration(bob, input, true))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.forActor(f.alice).permissions.grant({
    entityId: scope.scopeId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(await rejection(planAgentObjectConfiguration(bob, input))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      publishAgentObjectConfiguration(
        bob,
        {
          ...dealVariantScope,
          configuration: { expectedRevision: 0, catalog: current.catalog },
        },
        true,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await f.forActor(f.alice).permissions.grant({
    entityId: scope.scopeId,
    actorEntityId: f.bob,
    level: "owner",
  });
  const fieldId = crypto.randomUUID();
  input.configuration.fields.push({ id: fieldId, name: "Private", type: "text" });
  input.configuration.catalog.variants[0]!.fields.push({ fieldId });
  expect(await rejection(publishAgentObjectConfiguration(bob, input, false))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
});

test("retirement needs server approval and stale approvals cannot overwrite configuration", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  input.catalog.variants.push({ id: crypto.randomUUID(), name: "Review", fields: [] });
  input.layoutByVariant[input.catalog.variants[1]!.id] = input.layouts[0]!.id;
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  const next = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  next.catalog.variants[1]!.retired = true;
  const proposed = { ...scope, configuration: next };
  expect(await planAgentObjectConfiguration(ctx, proposed)).toMatchObject({ destructive: true });
  expect(await rejection(publishAgentObjectConfiguration(ctx, proposed, false))).toBeInstanceOf(
    AccessDeniedError,
  );
  await publishAgentObjectConfiguration(ctx, proposed, true);
  expect(
    (await readProjectTaskConfiguration(ctx, scope.scopeId)).catalog.variants[1]!.retired,
  ).toBe(true);
  expect(await rejection(publishAgentObjectConfiguration(ctx, proposed, true))).toBeInstanceOf(
    ConflictError,
  );
});

test("approval never permits category rebinding or requirement migrations", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  input.catalog.lifecycles[0]!.states[0]!.category = "in_progress";
  expect(
    await rejection(publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, true)),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: input })),
  ).toBeInstanceOf(ValidationError);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
  const terminal = configuration(current);
  terminal.catalog.lifecycles[0]!.states[0]!.terminal = true;
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: terminal })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      publishAgentObjectConfiguration(ctx, { ...scope, configuration: terminal }, true),
    ),
  ).toBeInstanceOf(ValidationError);
  const restricted = configuration(current);
  restricted.catalog.lifecycles[0]!.transitions = [];
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: restricted })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      publishAgentObjectConfiguration(ctx, { ...scope, configuration: restricted }, true),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
});

test("workspace and table management agents use existing catalogs and preserve human-only APIs", async () => {
  const agent = await ownedAgent(f);
  const unauthorizedAgent = await ownedAgent(f, "bob", "Bob configuration");
  const ctx = context(agent.actorId);
  const unauthorized = context(unauthorizedAgent.actorId);
  const human = context(f.alice);
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "tables",
    enabled: true,
  });
  const table = await tablesRepository(human).create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Tracker",
      columns: [],
    }),
  );
  for (const scope of [
    dealVariantScope,
    { objectKey: "table_row" as const, scopeId: table.entityId },
  ]) {
    const catalog: VariantCatalog = {
      variants: [{ id: crypto.randomUUID(), name: "Standard", fields: [] }],
      lifecycles: [],
    };
    const input = { ...scope, configuration: { expectedRevision: 0, catalog } };
    expect(await readAgentObjectConfiguration(ctx, scope)).toEqual({
      revision: 0,
      catalog: { variants: [], lifecycles: [] },
    });
    expect(await rejection(planAgentObjectConfiguration(unauthorized, input))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(
      await rejection(publishAgentObjectConfiguration(unauthorized, input, true)),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await planAgentObjectConfiguration(RepositoryContext.forRead(ctx.db, ctx.scope), input),
    ).toMatchObject({ destructive: false });
    const invalid = structuredClone(input);
    invalid.configuration.catalog.variants[0]!.fields.push({ fieldId: "unknown" });
    expect(await rejection(planAgentObjectConfiguration(ctx, invalid))).toBeInstanceOf(
      ValidationError,
    );
    expect(await publishAgentObjectConfiguration(ctx, input, false)).toEqual({
      revision: 1,
      catalog,
    });
    const retire = structuredClone(input);
    retire.configuration.expectedRevision = 1;
    const retired = { ...catalog.variants[0]!, retired: true };
    retire.configuration.catalog.variants = [retired];
    expect(await rejection(publishAgentObjectConfiguration(ctx, retire, false))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await publishAgentObjectConfiguration(ctx, retire, true)).toMatchObject({
      revision: 2,
      catalog: { variants: [{ retired: true }] },
    });
    expect(await rejection(planAgentObjectConfiguration(ctx, retire))).toBeInstanceOf(
      ConflictError,
    );
    expect(await rejection(publishAgentObjectConfiguration(ctx, retire, true))).toBeInstanceOf(
      ConflictError,
    );
    expect(await rejection(publishVariantCatalog(ctx, scope, 2, catalog))).toBeInstanceOf(
      AccessDeniedError,
    );
  }
});

test("display edits and equivalent workflow ordering need no approval", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  input.fields.push(
    { id: first, name: "First", type: "text" },
    { id: second, name: "Second", type: "text" },
  );
  const workflow: VariantCatalog["lifecycles"][number] = {
    id: crypto.randomUUID(),
    name: "Review",
    initialStateId: crypto.randomUUID(),
    states: [
      { id: crypto.randomUUID(), name: "Review", category: "in_review" },
      { id: crypto.randomUUID(), name: "Done", category: "completed" },
    ],
    transitions: [],
  };
  workflow.initialStateId = workflow.states[0]!.id;
  workflow.transitions!.push(
    { from: workflow.states[0]!.id, to: workflow.states[1]!.id, requiredFieldIds: [first, second] },
    { from: workflow.states[1]!.id, to: workflow.states[0]!.id },
  );
  const variantId = crypto.randomUUID();
  input.catalog.lifecycles.push(workflow);
  input.catalog.variants.push({
    id: variantId,
    name: "Review",
    lifecycleId: workflow.id,
    fields: [{ fieldId: first }, { fieldId: second }],
  });
  input.layoutByVariant[variantId] = input.layouts[0]!.id;
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  const next = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  for (const variant of next.catalog.variants) {
    variant.name += " renamed";
    variant.icon = "star";
    variant.color = "blue";
    variant.fields.reverse();
  }
  next.catalog.variants.reverse();
  next.catalog.lifecycles.reverse();
  for (const lifecycle of next.catalog.lifecycles) {
    lifecycle.name += " renamed";
    lifecycle.states.reverse();
    lifecycle.transitions?.reverse();
    for (const transition of lifecycle.transitions ?? []) transition.requiredFieldIds?.reverse();
    for (const state of lifecycle.states) {
      state.name += " renamed";
      state.color = "green";
    }
  }
  const reader = RepositoryContext.forRead(ctx.db, ctx.scope);
  expect(
    await planAgentObjectConfiguration(reader, { ...scope, configuration: next }),
  ).toMatchObject({ destructive: false });
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: next }, false);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).catalog).toEqual(next.catalog);
});

test("adding workflow edges or making transitions unrestricted is safe", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  const workflowId = crypto.randomUUID();
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const c = crypto.randomUUID();
  input.catalog.lifecycles.push({
    id: workflowId,
    name: "Review",
    initialStateId: a,
    states: [
      { id: a, name: "New", category: "not_started" },
      { id: b, name: "Review", category: "in_review" },
      { id: c, name: "Done", category: "completed" },
    ],
    transitions: [{ from: a, to: b }],
  });
  const variantId = crypto.randomUUID();
  input.catalog.variants.push({
    id: variantId,
    name: "Review",
    fields: [],
    lifecycleId: workflowId,
  });
  input.layoutByVariant[variantId] = input.layouts[0]!.id;
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  const next = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  next.catalog.lifecycles
    .find((item) => item.id === workflowId)!
    .transitions!.push({ from: b, to: c });
  expect(await planAgentObjectConfiguration(ctx, { ...scope, configuration: next })).toMatchObject({
    destructive: false,
  });
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: next }, false);
  const unrestricted = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  delete unrestricted.catalog.lifecycles.find((item) => item.id === workflowId)!.transitions;
  expect(
    await planAgentObjectConfiguration(ctx, { ...scope, configuration: unrestricted }),
  ).toMatchObject({ destructive: false });
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: unrestricted }, false);
});

test("preflight validates prospective task fields without writing and rejects impossible migrations", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  const fieldId = crypto.randomUUID();
  input.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  input.catalog.variants[0]!.fields.push({ fieldId, defaultValue: "invalid number" });
  const reader = RepositoryContext.forRead(ctx.db, ctx.scope);
  expect(
    await rejection(planAgentObjectConfiguration(reader, { ...scope, configuration: input })),
  ).toBeInstanceOf(ValidationError);
  input.catalog.variants[0]!.fields[0]!.defaultValue = 1;
  expect(
    await planAgentObjectConfiguration(reader, { ...scope, configuration: input }),
  ).toMatchObject({ destructive: false, revision: 0 });
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).fields).toEqual([]);
  expect(await f.db.select().from(objectExtensionFields)).toHaveLength(0);
  const removed = configuration(current);
  removed.catalog.lifecycles[0]!.states.pop();
  expect(
    await rejection(planAgentObjectConfiguration(reader, { ...scope, configuration: removed })),
  ).toBeInstanceOf(ValidationError);
});
