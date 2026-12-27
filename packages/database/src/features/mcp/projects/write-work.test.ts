import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { mcpTaskQueries } from "./tasks";
import { agentWrites } from "./writes";
import { expect, test } from "bun:test";

const f = setupDatabase();

for (const size of [1, 4]) {
  test(`compact project/task writes omit all final-detail statements for ${size} records`, async () => {
    const recorded = recordQueries();
    const ctx = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    const identity = { userId: "alice", organizationId: f.orgA };
    const writes = agentWrites(ctx, identity, {
      entityId: f.alice,
      name: "Alice",
      type: "human",
    });
    const queries = mcpTaskQueries(ctx, identity);
    const measure = async <T>(run: () => Promise<T>) => {
      const before = recorded.queries.length;
      const result = await run();
      return { result, statements: recorded.queries.length - before };
    };
    const records = Array.from({ length: size }, (_, index) => ({
      name: `Project ${index}`,
      description: "P".repeat(20_000),
    }));
    const fullProjects = await measure(() =>
      writes.createProjects({ requestId: crypto.randomUUID(), records }),
    );
    const compactProjects = await measure(() =>
      writes.createProjects({ requestId: crypto.randomUUID(), records, returning: "ids" }),
    );
    expect(compactProjects.result.records).toEqual([]);
    const projectIds = compactProjects.result.recordIds!;
    expect(projectIds).toHaveLength(size);
    const projectDetail = await measure(async () => {
      for (const projectId of projectIds) {
        expect(await queries.getProject({ projectId })).toMatchObject({
          id: projectId,
          description: records[0]!.description,
        });
      }
    });
    expect(projectDetail.statements).toBeGreaterThan(0);
    expect(fullProjects.statements - compactProjects.statements).toBe(projectDetail.statements);
    const projectUpdates = projectIds.map((recordId, index) => ({
      recordId,
      changes: { name: `Renamed ${index}` },
    }));
    const fullProjectUpdate = await measure(() =>
      writes.updateProjects({ requestId: crypto.randomUUID(), updates: projectUpdates }),
    );
    const compactProjectUpdate = await measure(() =>
      writes.updateProjects({
        requestId: crypto.randomUUID(),
        updates: projectUpdates.map((update) => ({
          ...update,
          changes: { name: `${update.changes.name} compact` },
        })),
        returning: "ids",
      }),
    );
    expect(compactProjectUpdate.result).toEqual({ records: [], recordIds: projectIds });
    expect(fullProjectUpdate.statements - compactProjectUpdate.statements).toBe(
      projectDetail.statements,
    );
    const tasks = projectIds.map((projectId, index) => ({
      projectId,
      title: `Task ${index}`,
      description: "T".repeat(20_000),
    }));
    const fullTasks = await measure(() =>
      writes.createTasks({ requestId: crypto.randomUUID(), records: tasks }),
    );
    const compactTasks = await measure(() =>
      writes.createTasks({
        requestId: crypto.randomUUID(),
        records: tasks,
        returning: "ids",
      }),
    );
    expect(compactTasks.result.records).toEqual([]);
    const taskIds = compactTasks.result.recordIds!;
    expect(taskIds).toHaveLength(size);
    const taskDetail = await measure(async () => {
      for (const [index, taskId] of taskIds.entries()) {
        expect(await queries.getTask(taskId)).toMatchObject({
          title: tasks[index]!.title,
          project: { id: projectIds[index] },
          description: tasks[index]!.description,
        });
      }
    });
    expect(taskDetail.statements).toBeGreaterThan(0);
    expect(fullTasks.statements - compactTasks.statements).toBe(taskDetail.statements);
    const taskUpdates = taskIds.map((recordId) => ({
      recordId,
      changes: { description: "Changed" },
    }));
    const fullTaskUpdate = await measure(() =>
      writes.updateTasks({ requestId: crypto.randomUUID(), updates: taskUpdates }),
    );
    const compactTaskUpdate = await measure(() =>
      writes.updateTasks({
        requestId: crypto.randomUUID(),
        updates: taskUpdates.map((update) => ({
          ...update,
          changes: { description: "Compact changed" },
        })),
        returning: "ids",
      }),
    );
    expect(compactTaskUpdate.result).toEqual({ records: [], recordIds: taskIds });
    expect(fullTaskUpdate.statements - compactTaskUpdate.statements).toBe(taskDetail.statements);
    for (const taskId of taskIds)
      expect((await queries.getTask(taskId)).description).toBe("Compact changed");
  });
}
