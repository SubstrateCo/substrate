import { createInterface, updateInterface } from "@substrate/contracts/interfaces/definition";

import { organizationApps } from "../../core/apps/schema";
import { normalizeObjectPatch } from "../../core/objects";
import { RepositoryContext } from "../../core/repository-context";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { entityActivity } from "../activity/schema";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { interfaceObject } from "./object";
import { interfacesRepository } from "./repository";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

test("definition-only publication reaches a version watch without expanding ordinary interface matches", async () => {
  const x = await subscriptionFixture(f);
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "interfaces",
    enabled: true,
  });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const repo = interfacesRepository(ctx);
  const definition = (text: string) => ({
    spec: {
      root: "page",
      elements: { page: { type: "Heading", props: { text } } },
    },
  });
  const first = await repo.create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Board",
      definition: definition("Original private definition"),
    }),
  );
  const ordinary = await x.subscribe({
    scope: "type",
    recordTypes: ["interface"],
    groups: ["content"],
    instructions: "Existing interface watch.",
  });
  const filtered = await x.subscribe({
    scope: "container",
    recordId: first.entityId,
    groups: ["content"],
    changedFields: ["description"],
    instructions: "Existing description filter.",
  });
  const bound = await x.subscribe({
    scope: "record",
    recordId: first.entityId,
    groups: ["content"],
    instructions: "Watch publication.",
  });
  await bindObjectFields(ctx, bound.id, {
    definitionId: "interface",
    expectedRevision: 0,
    fields: [{ id: "version", type: "number" }],
    conditions: [],
  });
  const input = updateInterface.parse({
    requestId: crypto.randomUUID(),
    interfaceId: first.entityId,
    expectedVersion: 1,
    definition: definition("Changed private definition"),
  });
  expect((await repo.update(input)).version).toBe(2);
  expect((await x.reload(bound)).eventsMatched).toBe(1);
  expect((await x.reload(ordinary)).eventsMatched).toBe(0);
  expect((await x.reload(filtered)).eventsMatched).toBe(0);
  const updates = () =>
    f.db
      .select()
      .from(entityActivity)
      .where(
        and(eq(entityActivity.entityId, first.entityId), eq(entityActivity.action, "updated")),
      );
  expect(await updates()).toEqual([expect.objectContaining({ changedFields: [], changes: null })]);
  expect(JSON.stringify(await updates())).not.toContain("private definition");
  expect(JSON.stringify(await x.items())).not.toContain("private definition");
  await repo.update(input);
  expect(await updates()).toHaveLength(1);
  expect((await x.reload(bound)).eventsMatched).toBe(1);

  await repo.update(
    updateInterface.parse({
      requestId: crypto.randomUUID(),
      interfaceId: first.entityId,
      expectedVersion: 2,
      name: "Renamed",
    }),
  );
  expect((await x.reload(bound)).eventsMatched).toBe(2);
  expect((await x.reload(ordinary)).eventsMatched).toBe(1);
  expect((await x.reload(filtered)).eventsMatched).toBe(0);
});

test("interface native metadata exposes no definition content and cannot bypass version publication", () => {
  const definition = interfaceObject("org");
  expect(Object.keys(definition.fields)).toEqual(["name", "description", "version"]);
  for (const field of ["name", "description", "version", "definition"])
    expect(() => normalizeObjectPatch(definition, { [field]: "changed" })).toThrow();
});
