import type { Lifecycle } from "@substrate/contracts/objects/variants";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { arrangeWorkflowGraph } from "./workflow-arrangement";
import {
  addTransition,
  autoPositions,
  canConnect,
  connectionIssue,
  newWorkflow,
  patchStatus,
  reconnectTransition,
  restoreWorkflowSnapshot,
  unrestricted,
  workflowIssues,
  workflowSnapshot,
} from "./workflow-model";
import { expect, test } from "bun:test";

function fixture(): Lifecycle {
  return {
    id: "workflow",
    name: "Delivery",
    initialStateId: "todo",
    states: [
      { id: "todo", name: "To do", category: "not_started" },
      { id: "doing", name: "Doing", category: "in_progress" },
      { id: "done", name: "Done", category: "completed", terminal: true },
      { id: "retired", name: "Old", category: "not_started", retired: true },
    ],
    transitions: [
      { from: "todo", to: "doing", requiredFieldIds: ["estimate"] },
      { from: "doing", to: "done" },
    ],
  };
}

test("a new workflow has all native categories, a valid initial status, and no transition restriction", () => {
  const workflow = newWorkflow("Launch");
  expect(workflow.states.map((state) => state.category)).toEqual([
    "not_started",
    "in_progress",
    "in_review",
    "completed",
    "canceled",
  ]);
  expect(workflow.initialStateId).toBe(workflow.states[0]!.id);
  expect(workflow).not.toHaveProperty("transitions");
  expect(workflow.states.filter((state) => state.terminal).map((state) => state.category)).toEqual([
    "completed",
    "canceled",
  ]);
  expect(new Set([workflow.id, ...workflow.states.map((state) => state.id)]).size).toBe(6);
  expect(workflowIssues(workflow, [])).toEqual([]);
});

test("connections reject duplicates, self loops, retired endpoints, missing statuses, and terminal sources", () => {
  const workflow = fixture();
  for (const [from, to] of [
    ["todo", "doing"],
    ["todo", "todo"],
    ["retired", "todo"],
    ["todo", "retired"],
    ["missing", "todo"],
    ["done", "todo"],
  ]) {
    expect(canConnect(workflow, from!, to!)).toBe(false);
    expect(addTransition(workflow, from!, to!)).toBe(workflow);
  }
  expect(canConnect(unrestricted(workflow), "doing", "todo")).toBe(false);
  expect(addTransition(workflow, "doing", "todo").transitions).toContainEqual({
    from: "doing",
    to: "todo",
  });
});

test("retiring a status removes its incoming and outgoing paths but preserves the status and other paths", () => {
  const workflow = fixture();
  workflow.transitions!.push({ from: "todo", to: "done" });
  const next = patchStatus(workflow, "doing", { retired: true });
  expect(next.states.find((state) => state.id === "doing")).toMatchObject({
    name: "Doing",
    retired: true,
  });
  expect(next.transitions).toEqual([{ from: "todo", to: "done" }]);
  expect(workflow.states.find((state) => state.id === "doing")!.retired).toBeUndefined();
});

test("reconnection retains requirements and rejects invalid replacements without deleting the old path", () => {
  const workflow = fixture();
  const next = reconnectTransition(workflow, "todo:doing", "todo", "done");
  expect(next.transitions).toEqual([
    { from: "todo", to: "done", requiredFieldIds: ["estimate"] },
    { from: "doing", to: "done" },
  ]);
  for (const [from, to] of [
    ["doing", "done"],
    ["done", "todo"],
    ["todo", "todo"],
    ["todo", "retired"],
  ]) {
    expect(reconnectTransition(workflow, "todo:doing", from!, to!)).toBe(workflow);
  }
  expect(workflow.transitions![0]).toEqual({
    from: "todo",
    to: "doing",
    requiredFieldIds: ["estimate"],
  });
});

test("duplicate connection feedback explains why adding the same path is disabled", () => {
  expect(connectionIssue(fixture(), "todo", "doing")).toBe("This transition already exists.");
  expect(connectionIssue(fixture(), "doing", "todo")).toBeUndefined();
});

test("making a status terminal removes only its outgoing transitions", () => {
  const next = patchStatus(fixture(), "doing", { terminal: true });
  expect(next.transitions).toEqual([{ from: "todo", to: "doing", requiredFieldIds: ["estimate"] }]);
  expect(next.states.find((state) => state.id === "doing")!.terminal).toBe(true);
});

test("unrestricted mode omits transitions rather than storing an empty restricted graph", () => {
  const next = unrestricted(fixture());
  expect(next).not.toHaveProperty("transitions");
  expect(patchStatus(next, "doing", { name: "Working" })).not.toHaveProperty("transitions");
  expect(next.states.find((state) => state.id === "doing")!.name).toBe("Doing");
});

test("validation detects unreachable statuses through cycles without treating retired states as required destinations", () => {
  const workflow = fixture();
  expect(workflowIssues(workflow, [{ id: "estimate", name: "Estimate", type: "number" }])).toEqual(
    [],
  );
  workflow.states[2] = { ...workflow.states[2]!, terminal: false };
  workflow.transitions = [
    { from: "doing", to: "done" },
    { from: "done", to: "doing" },
  ];
  expect(workflowIssues(workflow, [])).toEqual([
    "“Doing” cannot be reached from the initial status.",
    "“Done” cannot be reached from the initial status.",
  ]);
});

test("validation and arrangement handle a reverse-ordered chain without rescanning the graph", () => {
  let stateReads = 0;
  let edgeReads = 0;
  const states = Array.from({ length: 32 }, (_, index) => ({
    get id() {
      stateReads++;
      return `s${index}`;
    },
    name: `Status ${index}`,
    category: "in_progress" as const,
  }));
  const transitions = states
    .slice(1)
    .map((_, index) => ({
      get from() {
        edgeReads++;
        return `s${index}`;
      },
      to: `s${index + 1}`,
    }))
    .reverse();
  const workflow = { ...fixture(), initialStateId: "s0", states, transitions };
  expect(workflowIssues(workflow, [])).toEqual([]);
  const validationReads = stateReads;
  edgeReads = 0;
  const positions = arrangeWorkflowGraph(workflow);
  expect(positions.s31!.x).toBeGreaterThan(positions.s30!.x);
  expect(validationReads).toBeLessThanOrEqual(4 * states.length);
  expect(edgeReads).toBeLessThanOrEqual(4 * transitions.length);
});

test("validation catches blank and duplicate names, retired initial status, and stale requirements", () => {
  const workflow = fixture();
  workflow.name = "";
  workflow.initialStateId = "retired";
  workflow.states[1] = { ...workflow.states[1]!, name: " to DO ", requiredFieldIds: ["missing"] };
  const issues = workflowIssues(workflow, []);
  expect(issues).toContain("Enter a workflow name.");
  expect(issues).toContain("Choose an active initial status.");
  expect(issues).toContain("“ to DO ” is used by more than one active status.");
  expect(issues).toContain("“ to DO ” requires a field that is no longer available.");
  expect(issues).toContain("A transition requires a field that is no longer available.");
});

test("auto layout separates statuses in the same category and uses stable category columns", () => {
  const workflow = fixture();
  const positions = autoPositions(workflow);
  expect(positions.todo).toEqual({ x: 0, y: 0 });
  expect(positions.doing).toEqual({ x: 260, y: 0 });
  expect(positions.done).toEqual({ x: 780, y: 0 });
  expect(positions.retired).toEqual({ x: 0, y: 144 });
});

test("workflow validation reports invalid stored paths even when active statuses remain reachable", () => {
  const workflow = fixture();
  workflow.transitions!.push(
    { from: "done", to: "todo" },
    { from: "retired", to: "todo" },
    { from: "missing", to: "todo" },
    { from: "todo", to: "doing" },
    { from: "doing", to: "doing" },
  );
  const issues = workflowIssues(workflow, [{ id: "estimate", name: "Estimate", type: "number" }]);
  expect(issues).toContain("Terminal status “Done” cannot have outgoing transitions.");
  expect(issues).toContain("Remove transitions to or from retired statuses.");
  expect(issues).toContain("A transition refers to a status that is no longer available.");
  expect(issues).toContain("Remove duplicate transitions and transitions back to the same status.");
});

test("undo restores workflow properties without losing sibling field, type-name, or layout edits", () => {
  const value = standardTaskConfiguration("00000000-0000-4000-8000-000000000000");
  const snapshot = workflowSnapshot(value);
  const current = {
    ...value,
    fields: [{ id: "new", name: "New field", type: "text" as const }],
    layoutByVariant: { custom: "layout" },
    catalog: {
      ...value.catalog,
      lifecycles: [fixture()],
      variants: value.catalog.variants.map((variant) => ({
        ...variant,
        name: "Renamed task type",
        lifecycleId: "workflow",
      })),
    },
    positions: { todo: { x: 100, y: 100 } },
  };
  const restored = restoreWorkflowSnapshot(current, snapshot);
  expect(restored.catalog.lifecycles).toEqual(value.catalog.lifecycles);
  expect(restored.catalog.variants[0]!.lifecycleId).toBe(value.catalog.variants[0]!.lifecycleId);
  expect(restored.catalog.variants[0]!.name).toBe("Renamed task type");
  expect(restored.fields).toEqual(current.fields);
  expect(restored.layoutByVariant).toEqual(current.layoutByVariant);
  expect(restored.positions).toEqual(value.positions);
});
