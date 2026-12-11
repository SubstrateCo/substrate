import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { agentActions } from "./actions";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("an omitted parent keeps the current parent within a project but clears it when the task changes project", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Source" });
  const destination = await repos.projects.create({ name: "Destination" });
  const parent = await repos.tasks.create({ projectEntityId: source.entityId, title: "Parent" });
  const child = await repos.tasks.create({
    projectEntityId: source.entityId,
    parentTaskEntityId: parent.entityId,
    title: "Child",
  });
  const actions = agentActions(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    { organizationId: f.orgA, userId: "alice" },
    { entityId: f.alice, name: "Alice", type: "human" },
  );
  await actions.updateTask({ taskId: child.entityId, changes: { projectId: source.entityId } });
  expect((await repos.tasks.get(child.entityId)).parentTaskEntityId).toBe(parent.entityId);
  await actions.updateTask({
    taskId: child.entityId,
    changes: { projectId: destination.entityId },
  });
  expect(await repos.tasks.get(child.entityId)).toMatchObject({
    projectEntityId: destination.entityId,
    parentTaskEntityId: null,
  });
});
