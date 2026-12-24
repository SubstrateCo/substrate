import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { RepositoryContext } from "../../core/repository-context";
import { ConflictError } from "../../errors";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../testing/locks";
import { rejection } from "../../testing/rejection";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { agentObjectBindings } from "../agent-work/subscriptions/object-bindings.schema";
import { updateSubscription } from "../agent-work/subscriptions/subscriptions";
import { provisionExtensionFields, readExtensionSchema } from "./extensions/catalog";
import { changeObjectFieldAvailability } from "./field-availability";
import { publishVariantCatalog, readVariantCatalog } from "./variants/catalog";
import { expect, test } from "bun:test";

const f = setupDatabase();
const context = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });

// Keep the winner uncommitted while the other connection validates the prior snapshot.
async function race<T>(
  retiring: boolean,
  remove: ReturnType<typeof retire>,
  dependency: (tx: RepositoryContext) => Promise<T>,
) {
  const first = retiring ? remove : dependency;
  const second = retiring ? dependency : remove;
  const { pending } = await context().transaction(async (tx) => {
    await first(tx);
    const holder = await backendOf(tx.db);
    const pending = rejection(second(context()));
    await untilBlockedBy(holder, pending);
    return { pending };
  });
  expect(await pending).toBeInstanceOf(ConflictError);
}

function retire(fieldId: string, expectedSchemaVersion: number) {
  return (tx: RepositoryContext) =>
    changeObjectFieldAvailability(tx, {
      objectKey: "task",
      fieldId,
      action: "retire",
      expectedSchemaVersion,
    });
}

async function watch() {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Review changes.",
  });
  const bind = (expectedRevision: number) => (tx: RepositoryContext) =>
    bindObjectFields(tx, subscription.id, {
      definitionId: "task",
      expectedRevision,
      fields: [{ id: "priority", type: "select" }],
    });
  return { ...x, subscription, bind };
}

for (const first of ["retirement", "dependency"] as const) {
  const retiring = first === "retirement";
  test(`first native watch and first retirement serialize with ${first} first`, async () => {
    const x = await watch();
    const bind = x.bind(0);
    const remove = retire("priority", 0);
    await race(retiring, remove, bind);
    expect(await readExtensionSchema(context(), "task")).toMatchObject({
      revision: 1,
      retiredFieldIds: retiring ? ["priority"] : [],
    });
    const bindings = await f.db.select().from(agentObjectBindings);
    expect(bindings).toHaveLength(retiring ? 0 : 1);
    expect((await x.reload(x.subscription)).revision).toBe(
      x.subscription.revision + (retiring ? 0 : 1),
    );
  });

  test(`binding replacement and retirement serialize with ${first} first`, async () => {
    const x = await watch();
    const initial = await bindObjectFields(context(), x.subscription.id, {
      definitionId: "task",
      expectedRevision: 0,
      fields: [{ id: "description", type: "text" }],
    });
    const replace = x.bind(initial.revision);
    const remove = retire("priority", 1);
    await race(retiring, remove, replace);
    const [binding] = await f.db.select().from(agentObjectBindings);
    expect(binding).toMatchObject({
      revision: retiring ? 1 : 2,
      subscriptionRevision: (await x.reload(x.subscription)).revision,
      fields: [{ id: retiring ? "description" : "priority" }],
      disabledReason: null,
    });
    expect((await readExtensionSchema(context(), "task")).retiredFieldIds).toEqual(
      retiring ? ["priority"] : [],
    );
    if (!retiring) await retire("description", 1)(context());
  });

  test(`workflow requirement and retirement serialize with ${first} first`, async () => {
    const project = await f.forActor(f.alice).projects.create({ name: "Release" });
    const scope = { objectKey: "task", scopeId: project.entityId } as const;
    const fieldId = crypto.randomUUID();
    await provisionExtensionFields(context(), {
      objectKey: "task",
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [{ id: fieldId, name: "Reason", type: "text", multiline: false }],
    });
    const { catalog } = standardTaskConfiguration(project.entityId);
    catalog.variants[0]!.fields.push({ fieldId });
    catalog.lifecycles[0]!.states[1]!.requiredFieldIds = [fieldId];
    const publish = (tx: RepositoryContext) => publishVariantCatalog(tx, scope, 0, catalog);
    const remove = retire(fieldId, 1);
    await race(retiring, remove, publish);
    expect(await readVariantCatalog(context(), scope)).toEqual(
      retiring ? undefined : { catalog, revision: 1 },
    );
    expect((await readExtensionSchema(context(), "task")).retiredFieldIds).toEqual(
      retiring ? [fieldId] : [],
    );
  });

  test(`resuming a paused watch and retirement serialize with ${first} first`, async () => {
    const x = await watch();
    await x.bind(0)(context());
    const active = await x.reload(x.subscription);
    const paused = await x.run((db) => updateSubscription(db, active, { paused: true }, "owner"));
    const resume = (tx: RepositoryContext) =>
      tx.transaction((ctx) => updateSubscription(ctx.db, paused, { paused: false }, "owner"));
    const remove = retire("priority", 1);
    await race(retiring, remove, resume);
    expect((await x.reload(x.subscription)).status).toBe(retiring ? "paused" : "active");
    expect((await readExtensionSchema(context(), "task")).retiredFieldIds).toEqual(
      retiring ? ["priority"] : [],
    );
  });
}
