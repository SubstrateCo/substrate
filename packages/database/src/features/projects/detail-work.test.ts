import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, planNodes, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { readBaseline } from "../../testing/read-baseline";
import { rejection } from "../../testing/rejection";
import { workspaceTasks } from "../tasks/tasks.schema";
import { projectRepository } from "./repository";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

async function addTasks(projectEntityId: string, count: number) {
  await f.db.execute(sql`WITH made AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT gen_random_uuid(), ${f.orgA}, 'task', ${projectEntityId}::uuid, 'Bulk ' || n
      FROM generate_series(1, ${count}::int) n RETURNING entity_id)
    INSERT INTO ${workspaceTasks(f.orgA)} (organization_id, entity_id, project_entity_id)
    SELECT ${f.orgA}, entity_id, ${projectEntityId}::uuid FROM made`);
}

/** Adds tasks to the project, and a `blocks` link between every second pair of them. */
async function addLinkedTasks(projectEntityId: string, count: number) {
  await addTasks(projectEntityId, count);
  await f.db.execute(sql`WITH ranked AS (
      SELECT entity_id, row_number() OVER (ORDER BY entity_id) position FROM ${workspaceTasks(f.orgA)}
      WHERE organization_id = ${f.orgA} AND project_entity_id = ${projectEntityId}::uuid)
    INSERT INTO entity_links
      (organization_id, source_entity_id, target_entity_id, relation_type, created_by_actor_entity_id)
    SELECT ${f.orgA}, a.entity_id, b.entity_id, 'blocks', ${f.alice}::uuid
    FROM ranked a JOIN ranked b ON b.position = a.position + 1 WHERE a.position % 2 = 0
    ON CONFLICT DO NOTHING`);
  await f.db.execute(sql`ANALYZE entities, ${workspaceTasks(f.orgA)}, entity_links`);
}

test("project task items leave out their project and the optional fields they lack", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Sized" });
  const ids = [];
  for (let index = 0; index < 10; index++)
    ids.push(
      (
        await alice.tasks.create({
          projectEntityId: project.entityId,
          title: `Prepare the quarterly review item ${index}`,
          assigneeActorEntityId: f.alice,
          dueDate: "2026-12-01",
        })
      ).entityId,
    );
  await alice.tasks.setArchived(ids[0]!, true);
  const discussionId = await alice.tasks.ensureDiscussion(ids[1]!);
  const { tasks } = await alice.projects.getDetail(project.entityId);
  const [discussed, plain] = [ids[1], ids[2]].map((id) =>
    tasks.find((task) => task.entityId === id),
  );
  const [archived] = (await alice.projects.archivedTasks(project.entityId)).items;
  expect(archived).toMatchObject({ archivedByActorEntityId: f.alice });
  expect(Date.parse(archived!.archivedAt!)).not.toBeNaN();
  expect(discussed).toMatchObject({ discussionConversationId: discussionId });
  expect(Object.keys(plain!).sort()).toEqual(
    [
      "entityId",
      "parentTaskEntityId",
      "title",
      "status",
      "priority",
      "assigneeActorEntityId",
      "dueDate",
    ].sort(),
  );
  // An open task with a 35-character title was 383 bytes with its project and three nulls.
  expect(JSON.stringify(plain).length).toBeLessThanOrEqual(250);
});

test("opening a new project probes each task's two link ends at most once before statistics catch up", async () => {
  const alice = f.forActor(f.alice);
  const mine = await alice.projects.create({ name: "Planning" });
  const other = await alice.projects.create({ name: "Design" });
  await addTasks(mine.entityId, 25);
  await addTasks(other.entityId, 25);
  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const detail = await projectRepository(ctx).getDetail(mine.entityId);
  expect(detail.tasks).toHaveLength(25);
  expect(detail.links).toEqual([]);
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  const probes = planNodes(plan)
    .filter((node) => node["Relation Name"] === "entity_links")
    .reduce((total, node) => total + node["Actual Loops"], 0);
  expect(probes).toBeLessThanOrEqual(detail.tasks.length * 2);
}, 60_000);

test("project detail reads the links of its own tasks, not every link of the workspace", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Mine" });
  const other = await alice.projects.create({ name: "Other" });
  const task = (projectEntityId: string, title: string) =>
    alice.tasks.create({ projectEntityId, title });
  const a = await task(project.entityId, "A");
  const b = await task(project.entityId, "B");
  const c = await task(project.entityId, "C");
  const x = await task(other.entityId, "X");
  // Inside the project, into it, and out of it: each link shows once, in the order made.
  await alice.tasks.addLink(a.entityId, "blocks", b.entityId);
  await alice.tasks.addLink(x.entityId, "blocks", a.entityId);
  await alice.tasks.addLink(c.entityId, "related_to", x.entityId);
  const expected = [
    [a.entityId, b.entityId],
    [x.entityId, a.entityId],
    [c.entityId, x.entityId].sort(),
  ];
  const work = [];
  for (const tasks of [1000, 3000] as const) {
    await addLinkedTasks(other.entityId, tasks === 1000 ? 1000 : 2000);
    const recorded = recordQueries();
    const ctx = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    const detail = await projectRepository(ctx).getDetail(project.entityId);
    expect(detail.links.map((link) => [link.source!.entityId, link.target!.entityId])).toEqual(
      expected,
    );
    expect(detail.links.map((link) => link.blocking)).toEqual([true, true, false]);
    await readBaseline(
      `project detail, 3 tasks + ${tasks} unrelated`,
      () => alice.projects.getDetail(project.entityId),
      detail,
    );
    expect(recorded.queries).toHaveLength(1);
    const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
    work.push({
      links: rowsVisited(plan, (node) => node["Relation Name"] === "entity_links"),
      tasks: rowsVisited(plan, (node) => node["Relation Name"] === "tasks"),
    });
  }
  // Plan choices can vary; unrelated growth must not exceed the fixed per-project work budget.
  for (const measured of work) {
    expect(measured.links).toBeLessThanOrEqual(10);
    expect(measured.tasks).toBeLessThanOrEqual(25);
  }
});

test("a task change reads only that task and its links, in one statement, whatever the project holds", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Big" });
  const other = await alice.projects.create({ name: "Other" });
  // 100 tasks and 50 links between them, made before the tasks this test changes.
  await addLinkedTasks(project.entityId, 100);
  const changed = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Prepare the quarterly review item",
    assigneeActorEntityId: f.alice,
    dueDate: "2026-12-01",
  });
  const blocker = await alice.tasks.create({ projectEntityId: project.entityId, title: "Blocker" });
  const elsewhere = await alice.tasks.create({
    projectEntityId: other.entityId,
    title: "Elsewhere",
  });
  await alice.tasks.addLink(blocker.entityId, "blocks", changed.entityId);
  const recorded = recordQueries();
  const ctx = new RepositoryContext(recorded.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const read = await projectRepository(ctx).getTasks(project.entityId, [
    changed.entityId,
    elsewhere.entityId,
  ]);
  // The task in another project is not this project's to report.
  expect(read.tasks.map((task) => task.entityId)).toEqual([changed.entityId]);
  expect(read.links.map((link) => [link.source!.entityId, link.target!.entityId])).toEqual([
    [blocker.entityId, changed.entityId],
  ]);
  expect(recorded.queries).toHaveLength(1);
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  // The 50 other links of the project are not read: each named task's links come by index.
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "entity_links")).toBeLessThan(5);
  // The full detail of this project is about 40 KB.
  expect(JSON.stringify(read).length).toBeLessThan(1000);
  const full = await alice.projects.getDetail(project.entityId);
  expect(JSON.stringify(full).length).toBeGreaterThan(30_000);
  // A link to another project's task comes with it, once.
  await alice.tasks.addLink(changed.entityId, "related_to", elsewhere.entityId);
  const linked = await alice.projects.getTasks(project.entityId, [
    changed.entityId,
    blocker.entityId,
  ]);
  const pairs = linked.links.map((link) => [link.source!.entityId, link.target!.entityId]);
  expect(pairs).toEqual(
    expect.arrayContaining([
      [blocker.entityId, changed.entityId],
      [changed.entityId, elsewhere.entityId].sort(),
    ]),
  );
  expect(new Set(linked.links.map((link) => link.id)).size).toBe(linked.links.length);
  const named = new Set([changed.entityId, blocker.entityId]);
  expect(pairs.every((pair) => pair.some((id) => named.has(id!)))).toBe(true);
});

test("malformed archived task cursors fail before reaching database casts", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Cursor validation" });
  for (const cursor of [
    `2026-02-31T12:00:00.123456Z|${project.entityId}`,
    `2026-12-01T12:00:00.123456Z|${"-".repeat(36)}`,
  ]) {
    expect(await rejection(alice.projects.archivedTasks(project.entityId, cursor))).toBeInstanceOf(
      ValidationError,
    );
  }
});

test("the project detail leaves archived tasks to their own paged read and names archived parents", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Aged" });
  const parent = await alice.tasks.create({ projectEntityId: project.entityId, title: "Parent" });
  const child = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Child",
    parentTaskEntityId: parent.entityId,
  });
  const old = [];
  for (let index = 0; index < 52; index++)
    old.push(
      (await alice.tasks.create({ projectEntityId: project.entityId, title: `Old ${index}` }))
        .entityId,
    );
  for (const id of old) await alice.tasks.setArchived(id, true);
  await alice.tasks.setArchived(parent.entityId, true);
  const detail = await alice.projects.getDetail(project.entityId);
  expect(detail.tasks.map((task) => task.entityId)).toEqual([child.entityId]);
  expect(detail.archivedParents).toEqual([
    { entityId: parent.entityId, title: "Parent", archivedAt: expect.any(String) },
  ]);
  const first = await alice.projects.archivedTasks(project.entityId);
  expect(first.items).toHaveLength(50);
  const second = await alice.projects.archivedTasks(project.entityId, first.nextCursor!);
  expect(second.nextCursor).toBeNull();
  // Most recently archived first, each once.
  expect([...first.items, ...second.items].map((task) => task.entityId)).toEqual([
    parent.entityId,
    ...old.toReversed(),
  ]);
  expect(first.items[0]).toMatchObject({ archivedByActorEntityId: f.alice });
  for (const read of [
    () => f.forActor(f.bob).projects.archivedTasks(project.entityId),
    () => f.forActor(f.bob).projects.getTasks(project.entityId, [child.entityId]),
  ])
    expect(await rejection(read())).toBeInstanceOf(AccessDeniedError);
});

test("link ends in the project leave out its ID and name; ends elsewhere keep theirs", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Home" });
  const other = await alice.projects.create({ name: "Away" });
  const a = await alice.tasks.create({ projectEntityId: project.entityId, title: "A" });
  const b = await alice.tasks.create({ projectEntityId: project.entityId, title: "B" });
  const x = await alice.tasks.create({ projectEntityId: other.entityId, title: "X" });
  await alice.tasks.addLink(a.entityId, "blocks", b.entityId);
  await alice.tasks.addLink(a.entityId, "blocks", x.entityId);
  const { links } = await alice.projects.getDetail(project.entityId);
  expect(links.map((link) => [link.source, link.target])).toEqual([
    [
      { entityId: a.entityId, title: "A", status: "not_started" },
      { entityId: b.entityId, title: "B", status: "not_started" },
    ],
    [
      { entityId: a.entityId, title: "A", status: "not_started" },
      {
        entityId: x.entityId,
        title: "X",
        status: "not_started",
        projectEntityId: other.entityId,
        projectName: "Away",
      },
    ],
  ]);
  const read = await alice.projects.getTasks(project.entityId, [b.entityId]);
  expect(read.links[0]!.target).not.toHaveProperty("projectName");
});
