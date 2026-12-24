import { RepositoryContext } from "../../core/repository-context";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { entityActivity } from "../activity/schema";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

test("project edits supply precise scalar changes only to an authorized object binding", async () => {
  const x = await subscriptionFixture(f);
  const ordinary = await x.subscribe({
    scope: "type",
    recordTypes: ["project"],
    groups: ["content"],
    instructions: "Existing project watch.",
  });
  const bound = await x.subscribe({
    scope: "record",
    recordId: x.project.entityId,
    groups: ["content"],
    instructions: "Watch the project name.",
  });
  await bindObjectFields(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    bound.id,
    {
      definitionId: "project",
      expectedRevision: 0,
      fields: [{ id: "name", type: "text" }],
      conditions: [{ fieldId: "name", operator: "equals", value: "Released" }],
    },
  );
  const edit = (name: string, description = "") =>
    x.alice.projects.update(x.project.entityId, { name, description });
  const updates = () =>
    f.db
      .select()
      .from(entityActivity)
      .where(
        and(eq(entityActivity.entityId, x.project.entityId), eq(entityActivity.action, "updated")),
      );

  await edit(" Launch ");
  expect(await updates()).toEqual([]);
  await x.alice.projects.update(x.project.entityId, { description: "Description only" });
  expect((await x.reload(bound)).eventsMatched).toBe(0);
  await x.alice.projects.update(x.project.entityId, { name: " Released " });
  expect(await x.alice.projects.get(x.project.entityId)).toMatchObject({
    name: "Released",
    description: "Description only",
  });
  expect((await x.reload(bound)).eventsMatched).toBe(1);
  expect((await x.reload(ordinary)).eventsMatched).toBe(0);
  expect(await x.items()).toHaveLength(1);
  const activity = await updates();
  expect(
    activity
      .map((row) => row.changedFields)
      .sort((left, right) => left.join().localeCompare(right.join())),
  ).toEqual([["description"], ["name"]]);
  expect(activity.every((row) => row.changes === null)).toBe(true);
  await edit("Released", "Description only");
  expect(await updates()).toHaveLength(2);
  expect((await x.reload(bound)).eventsMatched).toBe(1);
  await x.alice.projects.update(x.project.entityId, { description: "" });
  expect(await x.alice.projects.get(x.project.entityId)).toMatchObject({
    name: "Released",
    description: "",
  });
  expect(await updates()).toHaveLength(3);
});
