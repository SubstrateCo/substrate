import type { TaskLinkEnd, TaskLinkView } from "./links.ts";
import {
  blockedTaskIds,
  defaultTaskFilters,
  descendantIds,
  filterTasks,
  hasActiveFilters,
  taskRelations,
  type TaskListItem,
} from "./task-list.ts";
import { expect, test } from "bun:test";

const task = (title: string, fields: Partial<TaskListItem> = {}): TaskListItem => ({
  entityId: title,
  parentTaskEntityId: null,
  title,
  status: "not_started",
  priority: "none",
  assigneeActorEntityId: null,
  dueDate: null,
  ...fields,
});

const tasks = [
  task("Write launch notes", {
    priority: "low",
    dueDate: "2026-11-20",
    assigneeActorEntityId: "a",
  }),
  task("Fix login bug", { priority: "urgent", status: "completed", assigneeActorEntityId: "b" }),
  task("Plan beta", { priority: "high", dueDate: "2026-11-10" }),
];
const titles = (list: TaskListItem[]) => list.map((item) => item.title);

test("text filter matches titles without regard to case", () => {
  expect(titles(filterTasks(tasks, { ...defaultTaskFilters, query: "  LAUNCH " }))).toEqual([
    "Write launch notes",
  ]);
});

test("active scope hides completed and canceled tasks", () => {
  expect(titles(filterTasks(tasks, { ...defaultTaskFilters, scope: "active" }))).toEqual([
    "Write launch notes",
    "Plan beta",
  ]);
});

test("assignee filter separates unassigned tasks from a chosen actor", () => {
  expect(titles(filterTasks(tasks, { ...defaultTaskFilters, assignee: "unassigned" }))).toEqual([
    "Plan beta",
  ]);
  expect(titles(filterTasks(tasks, { ...defaultTaskFilters, assignee: "b" }))).toEqual([
    "Fix login bug",
  ]);
});

test("priority sort puts urgent first and no priority last", () => {
  const list = [...tasks, task("Someday")];
  expect(titles(filterTasks(list, { ...defaultTaskFilters, sort: "priority" }))).toEqual([
    "Fix login bug",
    "Plan beta",
    "Write launch notes",
    "Someday",
  ]);
});

test("due date sort puts the soonest first and undated tasks last", () => {
  expect(titles(filterTasks(tasks, { ...defaultTaskFilters, sort: "dueDate" }))).toEqual([
    "Plan beta",
    "Write launch notes",
    "Fix login bug",
  ]);
});

test("sorting does not count as filtering", () => {
  expect(hasActiveFilters({ ...defaultTaskFilters, sort: "title" })).toBe(false);
  expect(hasActiveFilters({ ...defaultTaskFilters, query: " " })).toBe(false);
  expect(hasActiveFilters({ ...defaultTaskFilters, scope: "active" })).toBe(true);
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
  const child = (entityId: string, parent: string) =>
    task(entityId, { parentTaskEntityId: parent });
  const tree = [
    child("grandchild", "child"),
    task("root"),
    child("child", "root"),
    child("sibling-child", "sibling"),
    task("sibling"),
  ];
  expect([...descendantIds(tree, "root")].sort()).toEqual(["child", "grandchild"]);
  expect([...descendantIds(tree, "grandchild")]).toEqual([]);
});

test("only open tasks with an open blocker are blocked, and the filter keeps only them", () => {
  const list = [
    task("open"),
    task("done", { status: "completed" }),
    task("free"),
    task("unblocked"),
  ];
  const links = [
    link("1", "blocks", "free", "open"),
    link("2", "blocks", "free", "done"),
    link("3", "blocks", "done", "unblocked", false),
    link("4", "related_to", "free", "unblocked"),
  ];
  const blocked = blockedTaskIds(links, list);
  expect([...blocked]).toEqual(["open"]);
  expect(
    filterTasks(list, { ...defaultTaskFilters, scope: "blocked" }, blocked).map(
      (item) => item.entityId,
    ),
  ).toEqual(["open"]);
});
