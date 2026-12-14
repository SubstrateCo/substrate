import type { TaskLinkEnd, TaskLinkView } from "@substrate/contracts/tasks/links";

import { defaultTaskFilters, filterTasks } from "../list/task-filters";
import type { Task } from "../types";
import { blockedTaskIds, descendantIds, taskRelations } from "./task-relations";
import { expect, test } from "bun:test";

const task = (entityId: string, status: Task["status"] = "not_started"): Task => ({
  entityId,
  projectEntityId: "project",
  parentTaskEntityId: null,
  title: entityId,
  status,
  priority: "none",
  assigneeActorEntityId: null,
  dueDate: null,
});
const end = (entityId: string): TaskLinkEnd => ({
  entityId,
  title: entityId,
  status: "not_started",
  projectEntityId: "project",
  projectName: "Project",
});
const link = (
  id: string,
  kind: TaskLinkView["kind"],
  source: string | null,
  target: string | null,
  blocking = kind === "blocks",
): TaskLinkView => ({
  id,
  kind,
  source: source ? end(source) : null,
  target: target ? end(target) : null,
  blocking,
});

test("a task reads each link from its own side, in the standard relation order", () => {
  const links = [
    link("related", "related_to", "a", "b"),
    link("dup", "duplicates", "c", "a"),
    link("blocker", "blocks", null, "a"),
    link("blocked", "blocks", "a", "d"),
    link("elsewhere", "blocks", "c", "d"),
  ];
  expect(
    taskRelations(links, "a").map(({ id, relation, other, blocking }) => ({
      id,
      relation,
      other: other?.entityId ?? null,
      blocking,
    })),
  ).toEqual([
    { id: "blocked", relation: "blocks", other: "d", blocking: false },
    { id: "blocker", relation: "blocked_by", other: null, blocking: true },
    { id: "dup", relation: "duplicated_by", other: "c", blocking: false },
    { id: "related", relation: "related_to", other: "b", blocking: false },
  ]);
});

test("a task's descendants are its subtasks at every depth, not its siblings or itself", () => {
  const child = (entityId: string, parent: string) => ({
    ...task(entityId),
    parentTaskEntityId: parent,
  });
  const tasks = [
    child("grandchild", "child"),
    task("root"),
    child("child", "root"),
    child("sibling-child", "sibling"),
    task("sibling"),
  ];
  expect([...descendantIds(tasks, "root")].sort()).toEqual(["child", "grandchild"]);
  expect([...descendantIds(tasks, "grandchild")]).toEqual([]);
});

test("task move choices inspect parents once, even for a deeply nested task tree", () => {
  let parentsRead = 0;
  const tasks = Array.from({ length: 2_000 }, (_, index) => ({
    ...task(`task-${index}`),
    get parentTaskEntityId() {
      parentsRead++;
      return index ? `task-${index - 1}` : null;
    },
  }));
  const descendants = descendantIds(tasks, "task-0");
  expect(descendants).toEqual(new Set(tasks.slice(1).map((task) => task.entityId)));
  console.log(JSON.stringify({ taskDescendants: { parentsRead } }));
  expect(parentsRead).toBeLessThanOrEqual(tasks.length);
});

test("only open tasks with an open blocker are blocked, and the filter keeps only them", () => {
  const tasks = [task("open"), task("done", "completed"), task("free"), task("unblocked")];
  const links = [
    link("1", "blocks", "free", "open"),
    link("2", "blocks", "free", "done"),
    link("3", "blocks", "done", "unblocked", false),
    link("4", "related_to", "free", "unblocked"),
  ];
  const blocked = blockedTaskIds(links, tasks);
  expect([...blocked]).toEqual(["open"]);
  expect(
    filterTasks(tasks, { ...defaultTaskFilters, scope: "blocked" }, blocked).map(
      (item) => item.entityId,
    ),
  ).toEqual(["open"]);
});
