import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { projectRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("unconfigured project task reads keep the one-statement budget and native task fields", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Native" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "In review",
    status: "in_review",
  });
  const { db, queries } = recordQueries();
  const repository = projectRepository(
    new RepositoryContext(db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  for (const read of [
    () => repository.getDetail(project.entityId),
    () => repository.getTaskInspector(project.entityId, task.entityId),
    () => repository.getTasks(project.entityId, [task.entityId]),
  ]) {
    queries.length = 0;
    const result = await read();
    expect(queries).toHaveLength(1);
    expect(result.tasks).toEqual([
      {
        entityId: task.entityId,
        parentTaskEntityId: null,
        title: "In review",
        status: "in_review",
        priority: "none",
        assigneeActorEntityId: null,
        dueDate: null,
      },
    ]);
  }
});

test("configuration probes do not skip metadata when a project has a catalog or a layout override", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Configured" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Review",
    status: "in_review",
  });
  const configuration = await alice.projects.taskConfiguration(project.entityId);
  const {
    canEdit: _,
    revision,
    catalogRevision: _catalogRevision,
    extensionSchemaVersion: _schemaVersion,
    ...input
  } = configuration;
  input.layouts[0]!.name = "Custom";
  await alice.projects.publishTaskConfiguration(project.entityId, {
    ...input,
    expectedRevision: revision,
  });
  const layoutTask = (await alice.projects.getDetail(project.entityId)).tasks[0]!;
  expect(layoutTask.variants?.selection?.stateId).toBe(
    input.catalog.lifecycles[0]!.states.find((state) => state.category === "in_review")!.id,
  );
  expect(layoutTask.extensions).toEqual({ schemaVersion: 0, version: 0, values: {} });
  const customized = await alice.projects.taskConfiguration(project.entityId);
  const {
    canEdit: _canEdit,
    revision: expectedRevision,
    catalogRevision: _catalogRevision2,
    extensionSchemaVersion: _schemaVersion2,
    ...update
  } = customized;
  update.catalog.variants[0]!.name = "Issue";
  await alice.projects.publishTaskConfiguration(project.entityId, { ...update, expectedRevision });
  const catalogTask = (await alice.projects.getTasks(project.entityId, [task.entityId])).tasks[0]!;
  expect(catalogTask.variants?.catalog.variants[0]!.name).toBe("Issue");
  expect(catalogTask.variants?.revision).toBeGreaterThan(0);
});
