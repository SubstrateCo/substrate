import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { agentActions } from "./actions";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("fields, a move and destination labels read the task once plus the post-claim move checks", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Source" });
  const destination = await repos.projects.create({
    name: "Destination",
    taskLabels: [{ name: "Ready", color: "#0000ff" }],
  });
  const task = await repos.tasks.create({
    projectEntityId: source.entityId,
    title: "Before",
    dueDate: "2028-02-29",
  });
  const recorded = recordQueries();
  const actions = agentActions(
    new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    { organizationId: f.orgA, userId: "alice" },
    { entityId: f.alice, name: "Alice", type: "human" },
  );
  const labelIds = destination.taskLabels.map((label) => label.id);
  const updated = await actions.updateTask({
    taskId: task.entityId,
    changes: { title: "After", projectId: destination.entityId, labelIds },
  });
  expect(updated).toMatchObject({
    title: "After",
    projectEntityId: destination.entityId,
    parentTaskEntityId: null,
    labelIds,
  });
  expect(updated).toEqual(await repos.tasks.get(task.entityId));
  // One editable snapshot, one post-structural-claim row check, one subtree assignee check.
  expect(recorded.queries.filter((query) => selectsFrom(query, "tasks"))).toHaveLength(3);
  expect((await repos.activity.list(task.entityId)).items.map((item) => item.action)).toEqual(
    expect.arrayContaining(["title_changed", "project_changed", "labels_changed"]),
  );
});

test("field and label updates share one editable snapshot", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({
    name: "Project",
    taskLabels: [{ name: "Ready", color: "#0000ff" }],
  });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Before" });
  const recorded = recordQueries();
  const actions = agentActions(
    new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    { organizationId: f.orgA, userId: "alice" },
    { entityId: f.alice, name: "Alice", type: "human" },
  );
  const labelIds = project.taskLabels.map((label) => label.id);
  expect(
    await actions.updateTask({ taskId: task.entityId, changes: { title: "After", labelIds } }),
  ).toMatchObject({ title: "After", labelIds });
  expect(recorded.queries.filter((query) => selectsFrom(query, "tasks"))).toHaveLength(1);
});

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
