import type { Task } from "../types";
import { taskSwimlanes } from "./task-swimlanes";
import { expect, test } from "bun:test";

const task = (entityId: string, fields: Partial<Task> = {}): Task => ({
  entityId,
  projectEntityId: "project",
  parentTaskEntityId: null,
  title: entityId,
  status: "not_started",
  priority: "none",
  dueDate: null,
  assigneeActorEntityId: null,
  ...fields,
});
const ids = (tasks: Task[]) => tasks.map((task) => task.entityId);

test("label lanes include a task in each of its labels and retain unlabeled tasks", () => {
  const tasks = [
    task("both", { labelIds: ["bug", "design"] }),
    task("bug", { labelIds: ["bug"] }),
    task("unlabeled"),
  ];
  const lanes = taskSwimlanes(
    tasks,
    "label",
    [
      { id: "bug", name: "Bug", color: "#ef4444" },
      { id: "design", name: "Design", color: "#a855f7" },
    ],
    [],
  );
  expect(lanes.map((lane) => [lane.name, ids(lane.tasks)])).toEqual([
    ["Bug", ["both", "bug"]],
    ["Design", ["both"]],
    ["No label", ["unlabeled"]],
  ]);
  expect(tasks[0]?.labelIds).toEqual(["bug", "design"]);
});

test("assignee lanes keep unassigned and former members separate", () => {
  const lanes = taskSwimlanes(
    [
      task("assigned", { assigneeActorEntityId: "actor" }),
      task("former", { assigneeActorEntityId: "gone" }),
      task("free"),
    ],
    "assignee",
    [],
    [
      {
        entityId: "actor",
        name: "Alex",
        image: null,
        avatar: null,
        type: "human",
        assignable: true,
        email: null,
      },
    ],
  );
  expect(lanes.map((lane) => [lane.name, ids(lane.tasks)])).toEqual([
    ["Alex", ["assigned"]],
    ["Former member", ["former"]],
    ["Unassigned", ["free"]],
  ]);
});

test("unknown priority values do not become lane names or hide tasks", () => {
  const tasks = [task("missing"), task("invalid")];
  Reflect.deleteProperty(tasks[0]!, "priority");
  Reflect.set(tasks[1]!, "priority", "constructor");
  expect(taskSwimlanes(tasks, "priority", [], [])).toEqual([
    { id: "all", name: "All tasks", tasks },
  ]);
});

test("priority lanes use urgency order, retain no-priority tasks, and omit empty lanes", () => {
  const tasks = [
    task("none"),
    task("low", { priority: "low" }),
    task("urgent", { priority: "urgent" }),
  ];
  expect(
    taskSwimlanes(tasks, "priority", [], []).map((lane) => [lane.name, ids(lane.tasks)]),
  ).toEqual([
    ["Urgent", ["urgent"]],
    ["Low", ["low"]],
    ["No priority", ["none"]],
  ]);
  expect(taskSwimlanes(tasks, "none", [], [])).toEqual([{ id: "all", name: "All tasks", tasks }]);
});
