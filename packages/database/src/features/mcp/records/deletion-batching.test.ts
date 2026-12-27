import { entities } from "../../../core/entities/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { mcpRecordTools, requireDeletableRecords } from "./records";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const identity = () => ({ userId: "alice", organizationId: f.orgA });
const scope = () => ({ ...identity(), actorEntityId: f.alice });

test("task deletion prechecks keep the access-read budget fixed as the batch grows", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const ids: string[] = [];
  for (let index = 0; index < 5; index++)
    ids.push(
      (await repos.tasks.create({ projectEntityId: project.entityId, title: `Task ${index}` }))
        .entityId,
    );
  for (const count of [1, 5]) {
    const tracked = recordQueries();
    const selected = ids.slice(0, count);
    const accesses = await requireDeletableRecords(
      new RepositoryContext(tracked.db, scope()),
      "task",
      selected,
    );
    expect(accesses.map(({ entity }) => entity.entityId)).toEqual(selected);
    expect(tracked.queries.length).toBeLessThanOrEqual(2);
  }
  const hidden = await f.forActor(f.bob).projects.create({ name: "Private" });
  const secret = await f.forActor(f.bob).tasks.create({
    projectEntityId: hidden.entityId,
    title: "Secret",
  });
  const ctx = new RepositoryContext(f.db, scope());
  expect(
    await rejection(requireDeletableRecords(ctx, "task", [ids[0]!, secret.entityId])),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(requireDeletableRecords(ctx, "task", [ids[0]!, project.entityId])),
  ).toBeInstanceOf(ValidationError);
});

test.each([1, 5])(
  "task deletion resolves a depth-%i selected hierarchy without per-ancestor detail reads",
  async (depth) => {
    const repos = f.forActor(f.alice);
    const project = await repos.projects.create({ name: "Work" });
    const keep = await repos.tasks.create({ projectEntityId: project.entityId, title: "Keep" });
    const ids: string[] = [];
    for (let index = 0; index <= depth; index++) {
      const task = await repos.tasks.create({
        projectEntityId: project.entityId,
        parentTaskEntityId: ids.at(-1),
        title: `Task ${index}`,
      });
      ids.push(task.entityId);
    }
    const tracked = recordQueries();
    const recordIds = [ids.at(-1)!, ids[0]!];
    const result = await mcpRecordTools(
      new RepositoryContext(tracked.db, scope()),
      identity(),
    ).delete({ requestId: crypto.randomUUID(), recordType: "task", recordIds });
    expect(result).toEqual({ deleted: true, recordType: "task", recordIds });
    // Only the lifecycle's guarded root probe remains. Hierarchy depth adds no detail reads.
    expect(tracked.queries.filter((query) => selectsFrom(query, "tasks"))).toHaveLength(1);
    const deleted = await f.db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(inArray(entities.entityId, ids));
    expect(deleted).toHaveLength(ids.length);
    expect(deleted.every((row) => row.deletedAt !== null)).toBe(true);
    const [remaining] = await f.db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(eq(entities.entityId, keep.entityId));
    expect(remaining!.deletedAt).toBeNull();
  },
);
