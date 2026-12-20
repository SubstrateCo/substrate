import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { publishVariantCatalog, readVariantCatalog } from "../../objects/variants/catalog";
import { objectVariantRecords } from "../../objects/variants/schema";
import { subscriptionEventBodies } from "../subscriptions/events/delivery";
import { agentObjectBindings } from "../subscriptions/object-bindings.schema";
import { updateSubscription } from "../subscriptions/subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });

async function fixture() {
  const x = await subscriptionFixture(f);
  const variantId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const done = crypto.randomUUID();
  const standard = standardTaskConfiguration(x.project.entityId).catalog;
  await publishVariantCatalog(context(), { objectKey: "task", scopeId: x.project.entityId }, 0, {
    defaultVariantId: variantId,
    variants: [...standard.variants, { id: variantId, name: "Issue", lifecycleId, fields: [] }],
    lifecycles: [
      ...standard.lifecycles,
      {
        id: lifecycleId,
        name: "Issue workflow",
        initialStateId: first,
        states: [
          { id: first, name: "Triage", category: "in_progress" },
          { id: second, name: "Working", category: "in_progress" },
          { id: done, name: "Done", category: "completed" },
        ],
      },
    ],
  });
  const task = await x.alice.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Issue",
  });
  const owner = await ownerAgentWork(f.db, x.owner);
  const input = {
    userAgentId: x.agent.agentId,
    scope: "container" as const,
    recordId: x.project.entityId,
    events: ["content" as const],
    taskStatus: null,
    instructions: "Report entry into Working.",
    taskVariant: { variantId, expectedRevision: 1, toStateId: second },
  };
  const transition = async (stateId: string, revision = 1) => {
    const [selection] = await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.entityId, task.entityId));
    return x.alice.tasks.update(task.entityId, {
      variant: {
        variantId,
        stateId,
        expectedRevision: revision,
        expectedVersion: selection!.version,
      },
    });
  };
  return { ...x, owner, input, task, transition, first, second, done };
}

test("owner subscriptions match same-category state entry but not unrelated task edits", async () => {
  const x = await fixture();
  const { result: saved } = await x.owner.createSubscription(x.input);
  expect(saved.taskVariant).toMatchObject(x.input.taskVariant);
  expect(saved.taskStatus).toBeNull();
  await x.alice.tasks.update(x.task.entityId, { title: "Renamed" });
  await x.transition(x.done);
  expect(await x.items()).toEqual([]);
  await x.transition(x.first);
  expect(await x.items()).toEqual([]);
  expect((await x.transition(x.second)).status).toBe("in_progress");
  expect((await x.reload(saved)).eventsMatched).toBe(1);
  await x.alice.tasks.update(x.task.entityId, { title: "Still Working" });
  await x.transition(x.second);
  expect((await x.reload(saved)).eventsMatched).toBe(1);
  expect((await x.owner.listSubscriptions(x.agent.agentId))[0]!.taskVariant).toMatchObject(
    x.input.taskVariant,
  );
});

test("owner instruction and workflow edits rebind consent and retire queued old revisions", async () => {
  const x = await fixture();
  const { result: saved } = await x.owner.createSubscription(x.input);
  await x.transition(x.second);
  const [old] = await x.items();
  const { result: edited } = await x.owner.updateSubscription(saved.id, {
    taskVariant: {
      ...x.input.taskVariant,
      fromStateId: x.second,
      toStateId: x.first,
    },
  });
  expect(edited.instructions).toBe(saved.instructions);
  expect(edited.taskVariant).toMatchObject({ fromStateId: x.second, toStateId: x.first });
  const bodies = await subscriptionEventBodies(f.db, [old!]);
  expect(bodies.get(old!.id)).toContain("no longer authorized");
  await x.alice.tasks.update(x.task.entityId, { title: "No transition" });
  expect((await x.reload(saved)).eventsMatched).toBe(1);
  await x.transition(x.first);
  expect((await x.reload(saved)).eventsMatched).toBe(2);
  const revision = (await x.reload(saved)).revision;
  const current = (await x.items()).find(
    (item) =>
      item.sourceRef.source === "subscription_event" && item.sourceRef.revision === revision,
  )!;
  expect((await subscriptionEventBodies(f.db, [current])).get(current.id)).toContain(
    x.task.entityId,
  );
  await x.owner.updateSubscription(saved.id, { instructions: "Use a shorter report." });
  await x.transition(x.second);
  expect((await x.reload(saved)).eventsMatched).toBe(2);
  await x.transition(x.first);
  expect((await x.reload(saved)).eventsMatched).toBe(3);
});

test("paused subscription edits preserve the pause while rebinding the saved workflow condition", async () => {
  const x = await fixture();
  const { result: saved } = await x.owner.createSubscription(x.input);
  const row = await x.reload(saved);
  const paused = await x.run((db) => updateSubscription(db, row, { paused: true }, "agent"));
  const { result: edited } = await x.owner.updateSubscription(saved.id, {
    instructions: "Report concisely after resume.",
  });
  expect(edited.status).toBe("paused");
  expect(edited.pauseReason).toBe("agent");
  expect((await x.reload(saved)).pausedAt).toEqual(paused.pausedAt);
  expect(edited.taskVariant).toMatchObject(x.input.taskVariant);
  await x.transition(x.second);
  expect(await x.items()).toEqual([]);
  await x.owner.updateSubscription(saved.id, { paused: false });
  await x.transition(x.first);
  await x.transition(x.second);
  expect((await x.reload(saved)).eventsMatched).toBe(1);
});

test("workflow conditions cannot silently broaden on filter edits and clear only when explicit", async () => {
  const x = await fixture();
  const { result: saved } = await x.owner.createSubscription(x.input);
  expect(
    await rejection(x.owner.updateSubscription(saved.id, { events: ["progress"] })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(x.owner.updateSubscription(saved.id, { taskStatus: "completed" })),
  ).toBeInstanceOf(ValidationError);
  await x.transition(x.second);
  const [old] = await x.items();
  const { result: cleared } = await x.owner.updateSubscription(saved.id, {
    taskVariant: null,
    events: ["progress"],
    taskStatus: "completed",
  });
  expect(cleared.taskVariant).toBeUndefined();
  expect(cleared.taskStatus).toBe("completed");
  expect((await subscriptionEventBodies(f.db, [old!])).get(old!.id)).toContain(
    "no longer authorized",
  );
  await x.transition(x.first);
  await x.transition(x.second);
  expect((await x.reload(saved)).eventsMatched).toBe(1);
  await x.transition(x.done);
  expect((await x.reload(saved)).eventsMatched).toBe(2);
});

test("exact duplicate workflow creates stay idempotent but mismatched requests do not replace a watch", async () => {
  const x = await fixture();
  const { result: saved } = await x.owner.createSubscription(x.input);
  const { result: duplicate } = await x.owner.createSubscription(x.input);
  expect(duplicate).toEqual(saved);
  expect(
    await rejection(
      x.owner.createSubscription({
        ...x.input,
        taskVariant: { ...x.input.taskVariant, toStateId: x.done },
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(x.owner.createSubscription({ ...x.input, instructions: "Different work." })),
  ).toBeInstanceOf(ConflictError);
  const { result: ordinary } = await x.owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "container",
    recordId: x.project.entityId,
    instructions: "An unrelated idempotent create.",
  });
  expect(ordinary).toEqual(saved);
});

test("new variant conditions cannot be silently ignored by a preexisting ordinary subscription", async () => {
  const x = await fixture();
  const ordinary = await x.subscribe({
    scope: "container",
    recordId: x.project.entityId,
    groups: ["content"],
    instructions: x.input.instructions,
  });
  expect(await rejection(x.owner.createSubscription(x.input))).toBeInstanceOf(ConflictError);
  const { result: edited } = await x.owner.updateSubscription(ordinary.id, {
    taskVariant: x.input.taskVariant,
  });
  expect(edited.taskVariant).toMatchObject(x.input.taskVariant);
  await x.transition(x.second);
  expect((await x.reload(ordinary)).eventsMatched).toBe(1);
});

test("stale catalog revisions fail closed until the owner supplies fresh workflow consent", async () => {
  const x = await fixture();
  const { result: saved } = await x.owner.createSubscription(x.input);
  const scope = { objectKey: "task" as const, scopeId: x.project.entityId };
  const configured = (await readVariantCatalog(context(), scope))!;
  configured.catalog.variants.find(
    (variant) => variant.id === x.input.taskVariant.variantId,
  )!.name = "Renamed issue";
  await publishVariantCatalog(context(), scope, configured.revision, configured.catalog);
  expect(
    await rejection(
      x.owner.updateSubscription(saved.id, { instructions: "Stale instruction edit." }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await x.reload(saved)).instructions).toBe(x.input.instructions);
  expect(
    await rejection(x.owner.updateSubscription(saved.id, { taskVariant: x.input.taskVariant })),
  ).toBeInstanceOf(ValidationError);
  const { result: refreshed } = await x.owner.updateSubscription(saved.id, {
    taskVariant: { ...x.input.taskVariant, expectedRevision: 2 },
    instructions: "Freshly authorized report.",
  });
  expect(refreshed.taskVariant?.expectedRevision).toBe(2);
  await x.transition(x.second, 2);
  expect((await x.reload(saved)).eventsMatched).toBe(1);
});

test("invalid workflow conditions roll back creation and cannot target inaccessible projects", async () => {
  const x = await fixture();
  for (const taskVariant of [
    { ...x.input.taskVariant, toStateId: crypto.randomUUID() },
    { ...x.input.taskVariant, expectedRevision: 2 },
  ])
    expect(await rejection(x.owner.createSubscription({ ...x.input, taskVariant }))).toBeInstanceOf(
      ValidationError,
    );
  expect(await x.owner.listSubscriptions(x.agent.agentId)).toEqual([]);
  const privateProject = await f.forActor(f.bob).projects.create({ name: "Private" });
  expect(
    await rejection(x.owner.createSubscription({ ...x.input, recordId: privateProject.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await x.owner.listSubscriptions(x.agent.agentId)).toEqual([]);
});

test("variant-entry subscriptions ignore state changes inside the selected variant", async () => {
  const x = await fixture();
  const condition = {
    variantId: x.input.taskVariant.variantId,
    expectedRevision: 1,
    changedTo: true as const,
  };
  const { result: saved } = await x.owner.createSubscription({
    ...x.input,
    taskVariant: condition,
  });
  expect(saved.taskVariant).toMatchObject(condition);
  await x.transition(x.second);
  expect(await x.items()).toEqual([]);
  await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "New issue" });
  expect((await x.reload(saved)).eventsMatched).toBe(1);
});

test("disabled bindings require explicit workflow consent rather than an unrelated instruction edit", async () => {
  const x = await fixture();
  const { result: saved } = await x.owner.createSubscription(x.input);
  await f.db
    .update(agentObjectBindings)
    .set({ disabledReason: "incompatible_definition" })
    .where(eq(agentObjectBindings.subscriptionId, saved.id));
  expect(
    await rejection(x.owner.updateSubscription(saved.id, { instructions: "Try again." })),
  ).toBeInstanceOf(ValidationError);
  await x.transition(x.second);
  expect(await x.items()).toEqual([]);
  await x.owner.updateSubscription(saved.id, { taskVariant: x.input.taskVariant });
  await x.transition(x.first);
  await x.transition(x.second);
  expect((await x.reload(saved)).eventsMatched).toBe(1);
});
