import type { WorkspaceLabel } from "@substrate/contracts/labels";

import { taskDisplayFields } from "../task-fields";
import type { Task } from "../types";
import {
  defaultTaskFilters,
  clearedFilters,
  filterTasks,
  hasActiveFilters,
  taskAssignees,
  taskFilterValue,
  withTaskFilterValue,
} from "./task-filters";
import { taskViewOptions } from "./task-view-options";
import { expect, spyOn, test } from "bun:test";

const task = (title: string, fields: Partial<Task> = {}): Task => ({
  entityId: title,
  projectEntityId: "project",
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
const titles = (list: Task[]) => list.map((item) => item.title);
const visible = taskDisplayFields(() => true);

test("retired fields override populated task projections without changing saved choices", () => {
  const saved = {
    ...defaultTaskFilters,
    assignee: "a",
    sort: "dueDate" as const,
    scope: "active" as const,
  };
  const fields = taskDisplayFields((id) => id === "title");
  const options = taskViewOptions(tasks, [], saved, "state", "priority", fields);
  expect(options.groups.map((option) => option.value)).toEqual(["none"]);
  expect(options.swimlane).toBe("none");
  expect(options.filters).toEqual(defaultTaskFilters);
  expect(filterTasks(tasks, options.filters)).toEqual(tasks);
  expect(taskViewOptions(tasks, [], saved, "state", "priority", visible).filters).toEqual(saved);
});

test("empty values retain available grouping, sorting and unassigned filtering", () => {
  const filters = { ...defaultTaskFilters, assignee: "unassigned", sort: "dueDate" as const };
  const options = taskViewOptions([task("Empty")], [], filters, "assignee", "priority", visible);
  expect(options.groupBy).toBe("assignee");
  expect(options.swimlane).toBe("priority");
  expect(options.filters).toEqual(filters);
});

test("unavailable saved fields and removed filter options leave tasks visible", () => {
  const partial = task("Partial");
  Reflect.deleteProperty(partial, "priority");
  Reflect.deleteProperty(partial, "status");
  const saved = {
    ...defaultTaskFilters,
    sort: "priority" as const,
    assignee: "gone",
    labelIds: ["removed"],
    scope: "active" as const,
  };
  const list = [partial, ...tasks];
  const options = taskViewOptions(list, [], saved, "state", "priority", visible);
  expect(options.groupBy).toBe("none");
  expect(options.swimlane).toBe("none");
  expect(options.groups.map((option) => option.value)).toEqual(["assignee", "none"]);
  expect(options.lanes.map((option) => option.value)).toEqual(["none", "assignee"]);
  expect(options.filters).toEqual(defaultTaskFilters);
  expect(filterTasks(list, options.filters)).toEqual(list);
});

test("removing the last project label keeps the filter visible but clears its selection and lane", () => {
  const saved = { ...defaultTaskFilters, labelIds: ["bug", "removed"] };
  const labels: WorkspaceLabel[] = [{ id: "bug", name: "Bug", color: "#ef4444" }];
  const before = taskViewOptions(tasks, labels, saved, "none", "label", visible);
  expect(before.filters.labelIds).toEqual(["bug"]);
  expect(before.swimlane).toBe("label");
  const after = taskViewOptions(tasks, [], saved, "none", "label", visible);
  expect(after.fields.labels).toBe(true);
  expect(after.filters.labelIds).toEqual([]);
  expect(after.swimlane).toBe("none");
});

test("a saved type grouping falls back outside configured projects and columns exclude duplicate lanes", () => {
  expect(taskViewOptions(tasks, [], defaultTaskFilters, "type", "label", visible).groupBy).toBe(
    "none",
  );
  const options = taskViewOptions(tasks, [], defaultTaskFilters, "priority", "priority", visible);
  expect(options.groupBy).toBe("priority");
  expect(options.swimlane).toBe("none");
  expect(options.lanes.some((option) => option.value === "priority")).toBe(false);
});

test("search uses the displayed fallback without filling in a missing title", () => {
  const missing = task("missing");
  Reflect.deleteProperty(missing, "title");
  expect(filterTasks([missing], { ...defaultTaskFilters, query: "Untitled" })).toEqual([missing]);
  expect(missing.title).toBeUndefined();
});

test("task assignee choices inspect each task once rather than once per workspace actor", () => {
  const actors = Array.from({ length: 1_000 }, (_, index) => ({ entityId: `actor-${index}` }));
  let assignmentsRead = 0;
  const tasks = Array.from({ length: 2_000 }, () => ({
    get assigneeActorEntityId() {
      assignmentsRead++;
      return actors.at(-1)!.entityId;
    },
  }));
  expect(taskAssignees(actors, tasks)).toEqual([actors.at(-1)!]);
  expect(assignmentsRead).toBeLessThanOrEqual(tasks.length);
});

test("task assignee choices retain actor order and exclude unassigned and unavailable actors", () => {
  const actors = [{ entityId: "b" }, { entityId: "unused" }, { entityId: "a" }];
  expect(
    taskAssignees(actors, [
      task("A", { assigneeActorEntityId: "a" }),
      task("B", { assigneeActorEntityId: "b" }),
      task("Former", { assigneeActorEntityId: "former" }),
      task("Unassigned"),
    ]),
  ).toEqual([actors[0]!, actors[2]!]);
});

test("text filter matches titles without regard to case", () => {
  expect(titles(filterTasks(tasks, { ...defaultTaskFilters, query: "  LAUNCH " }))).toEqual([
    "Write launch notes",
  ]);
});

test("active scope hides completed and canceled tasks", () => {
  const list = [...tasks, task("Canceled", { status: "canceled" })];
  expect(titles(filterTasks(list, { ...defaultTaskFilters, scope: "active" }))).toEqual([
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

test("title sort keeps case-insensitive ties stable without per-comparison locale setup", () => {
  const list = [task("beta"), task("Alpha"), task("alpha"), task("Beta")];
  const compare = spyOn(String.prototype, "localeCompare");
  try {
    const sorted = filterTasks(list, { ...defaultTaskFilters, sort: "title" });
    const configured = compare.mock.calls.filter((args) => args[2] !== undefined);
    expect(titles(sorted)).toEqual(["Alpha", "alpha", "beta", "Beta"]);
    expect(configured).toHaveLength(0);
  } finally {
    compare.mockRestore();
  }
});

test("due date sort puts the soonest first and undated tasks last", () => {
  expect(titles(filterTasks(tasks, { ...defaultTaskFilters, sort: "dueDate" }))).toEqual([
    "Plan beta",
    "Write launch notes",
    "Fix login bug",
  ]);
});

test("filter-bar changes set scope and assignee and keep search and sort", () => {
  const filters = { ...defaultTaskFilters, query: "launch", sort: "title" as const };
  const blocked = withTaskFilterValue(filters, {
    scope: { operator: "is", values: ["blocked"] },
    assignee: { operator: "is", values: ["unassigned"] },
  });
  expect(blocked).toEqual({
    query: "launch",
    sort: "title",
    scope: "blocked",
    assignee: "unassigned",
    labelIds: [],
  });
  expect(taskFilterValue(blocked)).toEqual({
    scope: { operator: "is", values: ["blocked"] },
    assignee: { operator: "is", values: ["unassigned"] },
  });
  expect(withTaskFilterValue(blocked, {})).toEqual(filters);
});

test("sorting does not count as filtering", () => {
  expect(hasActiveFilters({ ...defaultTaskFilters, sort: "title" })).toBe(false);
  expect(hasActiveFilters({ ...defaultTaskFilters, query: " " })).toBe(false);
  expect(hasActiveFilters({ ...defaultTaskFilters, scope: "active" })).toBe(true);
});

test("multiple selected labels scan each task's labels at most once", () => {
  const labelIds = Array.from({ length: 20 }, (_, i) => `label-${i}`);
  let reads = 0;
  let elementsRead = 0;
  const list = Array.from({ length: 1_000 }, (_, i) => {
    const labels = ["other", i % 100 === 0 ? "label-19" : "unused"];
    for (const [index, label] of labels.entries()) {
      Object.defineProperty(labels, index, {
        get() {
          elementsRead++;
          return label;
        },
      });
    }
    return {
      ...task(String(i)),
      get labelIds() {
        reads++;
        return labels;
      },
    };
  });
  expect(titles(filterTasks(list, { ...defaultTaskFilters, labelIds }))).toEqual(
    Array.from({ length: 10 }, (_, i) => String(i * 100)),
  );
  expect(reads).toBeLessThanOrEqual(list.length);
  expect(elementsRead).toBeLessThanOrEqual(list.length * 2);
});

test("label filtering matches any chosen label and combines with other filters", () => {
  const labeled = [
    task("Login bug", { labelIds: ["bug"], assigneeActorEntityId: "a" }),
    task("Login polish", { labelIds: ["design", "frontend"], assigneeActorEntityId: "a" }),
    task("Other bug", { labelIds: ["bug"], assigneeActorEntityId: "b" }),
    task("Login without labels", { assigneeActorEntityId: "a" }),
  ];
  expect(
    titles(
      filterTasks(labeled, {
        ...defaultTaskFilters,
        labelIds: ["bug", "design"],
        query: "login",
        assignee: "a",
      }),
    ),
  ).toEqual(["Login bug", "Login polish"]);
  expect(filterTasks(labeled, { ...defaultTaskFilters, labelIds: ["deleted"] })).toEqual([]);
});

test("label selections round-trip through the filter bar and clear with other filters", () => {
  const filters = withTaskFilterValue(
    { ...defaultTaskFilters, sort: "title" },
    { labels: { operator: "is", values: ["bug", "design"] } },
  );
  expect(filters.labelIds).toEqual(["bug", "design"]);
  expect(taskFilterValue(filters)).toEqual({
    labels: { operator: "is", values: ["bug", "design"] },
  });
  expect(hasActiveFilters(filters)).toBe(true);
  expect(clearedFilters(filters)).toEqual({ ...defaultTaskFilters, sort: "title" });
  expect(withTaskFilterValue(filters, {}).labelIds).toEqual([]);
});
