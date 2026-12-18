import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { mcpTaskQueries } from "./tasks";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("agent task and project lists do not load descriptions that only record details use", async () => {
  const repos = f.forActor(f.alice);
  const projects = [];
  for (let index = 0; index < 20; index++) {
    const project = await repos.projects.create({
      name: `Project ${index}`,
      description: "P".repeat(20_000),
    });
    projects.push(project);
    await repos.tasks.create({
      projectEntityId: project.entityId,
      title: `Task ${index}`,
      description: "T".repeat(20_000),
    });
  }
  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const queries = mcpTaskQueries(ctx, { userId: "alice", organizationId: f.orgA });
  const projectList = await queries.listProjects({ limit: 50, archived: "active" });
  const taskList = await queries.listTasks({ limit: 50, archived: "active" });
  expect(new Set(projectList.items.map((project) => project.id))).toEqual(
    new Set(projects.map((project) => project.entityId)),
  );
  expect(taskList.items).toHaveLength(20);
  expect(taskList.items.every((task) => task.title.startsWith("Task "))).toBe(true);
  expect(taskList.nextCursor).toBeNull();
  expect(projectList.nextCursor).toBeNull();
  let bytes = 0;
  for (const [index, query] of recorded.queries.entries()) {
    // SAFETY: These parameters were recorded with this exact Drizzle read query.
    const rows = await f.db.$client.unsafe(query, recorded.parameters[index] as never[]);
    bytes += Buffer.byteLength(JSON.stringify(rows));
  }
  console.log(JSON.stringify({ agentTaskLists: { bytes, statements: recorded.queries.length } }));
  expect(recorded.queries.length).toBeLessThanOrEqual(3);
  expect(bytes).toBeLessThan(25_000);
  expect((await queries.getTask(taskList.items[0]!.id)).description).toBe("T".repeat(20_000));
  expect((await queries.getProject({ projectId: projects[0]!.entityId })).description).toBe(
    "P".repeat(20_000),
  );
});
