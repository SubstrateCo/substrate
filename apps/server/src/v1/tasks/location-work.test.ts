import { createRepositories } from "../../../../../packages/database/src/repositories";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import type { WorkspaceScope } from "../../shared/scope/types";
import { taskRoutes } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function readLocation(
  repositories: WorkspaceScope["repositories"],
  userId: string,
  organizationId: string,
  taskEntityId: string,
) {
  const response = await taskRoutes(repositories, organizationId, userId).request(
    `/task-location?organizationId=${organizationId}&taskEntityId=${taskEntityId}`,
  );
  return response.json();
}

test("task link location reads do not transfer the task description", async () => {
  await f.verifyEmails();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Home" });
  const task = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Large task",
    description: "D".repeat(20_000),
  });
  const recorded = recordQueries();
  const identity = { userId: "alice", organizationId: f.orgA };
  const repositories = await createRepositories(recorded.db).forSession(identity);
  recorded.queries.length = 0;
  recorded.parameters.length = 0;
  expect(await readLocation(repositories, "alice", f.orgA, task.entityId)).toEqual({
    success: true,
    data: { projectEntityId: project.entityId },
  });
  let bytes = 0;
  for (const [index, query] of recorded.queries.entries()) {
    // SAFETY: These parameters were recorded with this exact Drizzle read query.
    const rows = await f.db.$client.unsafe(query, recorded.parameters[index] as never[]);
    bytes += Buffer.byteLength(JSON.stringify(rows));
  }
  console.log(JSON.stringify({ taskLocation: { bytes, statements: recorded.queries.length } }));
  expect(recorded.queries).toHaveLength(1);
  expect(bytes).toBeLessThan(200);
});

test("task link locations follow moves and archives without exposing inaccessible tasks", async () => {
  await f.verifyEmails();
  const repos = f.forActor(f.alice);
  const home = await repos.projects.create({ name: "Home" });
  const away = await repos.projects.create({ name: "Away" });
  const task = await repos.tasks.create({ projectEntityId: home.entityId, title: "Move me" });
  const read = async (userId: string, taskEntityId = task.entityId, organizationId = f.orgA) =>
    readLocation(
      await createRepositories(f.db).forSession({ userId, organizationId }),
      userId,
      organizationId,
      taskEntityId,
    );
  expect(await read("alice")).toEqual({ success: true, data: { projectEntityId: home.entityId } });
  expect(await read("bob")).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  expect(await read("outsider", task.entityId, f.orgB)).toMatchObject({
    success: false,
    error: { code: "NOT_FOUND" },
  });
  await repos.tasks.move(task.entityId, home.entityId, away.entityId, null);
  await repos.tasks.setArchived(task.entityId, true, away.entityId);
  expect(await read("alice")).toEqual({ success: true, data: { projectEntityId: away.entityId } });
  await repos.tasks.delete(task.entityId, away.entityId);
  expect(await read("alice")).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
});
