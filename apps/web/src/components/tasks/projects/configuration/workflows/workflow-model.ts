import type { Lifecycle, LifecycleState } from "@substrate/contracts/objects/variants";
import { taskStatusLabels, taskStatusValues } from "@substrate/contracts/tasks";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

export type Transition = NonNullable<Lifecycle["transitions"]>[number];
export const edgeId = (from: string, to: string) => `${from}:${to}`;

export const statusColors = [
  { name: "Slate", value: "var(--muted-foreground)" },
  { name: "Blue", value: "var(--chart-1)" },
  { name: "Teal", value: "var(--chart-2)" },
  { name: "Green", value: "var(--chart-3)" },
  { name: "Orange", value: "var(--chart-4)" },
  { name: "Amber", value: "var(--chart-5)" },
] as const;

export function newWorkflow(name: string): Lifecycle {
  const states = taskStatusValues.map((category, index) => ({
    id: crypto.randomUUID(),
    name: taskStatusLabels[category],
    category,
    color: statusColors[index]!.value,
    terminal: category === "completed" || category === "canceled",
  }));
  return { id: crypto.randomUUID(), name, initialStateId: states[0]!.id, states };
}

export function autoPositions(workflow: Lifecycle): ProjectTaskConfiguration["positions"] {
  const rows = new Map<string, number>();
  return Object.fromEntries(
    workflow.states.map((state) => {
      const column = Math.max(
        0,
        taskStatusValues.findIndex((category) => category === state.category),
      );
      const row = rows.get(state.category) ?? 0;
      rows.set(state.category, row + 1);
      return [state.id, { x: column * 260, y: row * 144 }];
    }),
  );
}

export function canConnect(workflow: Lifecycle, from: string, to: string) {
  return connectionIssue(workflow, from, to) === undefined;
}

export function addTransition(workflow: Lifecycle, from: string, to: string): Lifecycle {
  if (!canConnect(workflow, from, to)) return workflow;
  return { ...workflow, transitions: [...workflow.transitions!, { from, to }] };
}

export function connectionIssue(workflow: Lifecycle, from: string, to: string): string | undefined {
  const source = workflow.states.find((state) => state.id === from);
  const target = workflow.states.find((state) => state.id === to);
  if (workflow.transitions === undefined)
    return "Switch to restricted movement to add transitions.";
  if (!source || !target) return "Choose an available status.";
  if (source.retired || target.retired) return "Retired statuses cannot be connected.";
  if (source.terminal) return "Terminal statuses cannot have outgoing transitions.";
  if (from === to) return "Choose a different destination status.";
  if (workflow.transitions.some((edge) => edge.from === from && edge.to === to))
    return "This transition already exists.";
}

export function reconnectTransition(
  workflow: Lifecycle,
  previousId: string,
  from: string,
  to: string,
): Lifecycle {
  const { transitions } = workflow;
  if (!transitions) return workflow;
  const previous = transitions.find((edge) => edgeId(edge.from, edge.to) === previousId);
  if (!previous || (previous.from === from && previous.to === to)) return workflow;
  if (!canConnect(workflow, from, to)) return workflow;
  return {
    ...workflow,
    transitions: transitions.map((edge) => (edge === previous ? { ...edge, from, to } : edge)),
  };
}

export function statusNameError(states: LifecycleState[], name: string, current?: LifecycleState) {
  const normalized = name.trim().toLocaleLowerCase();
  if (!normalized) return "Enter a status name.";
  if (current?.retired) return;
  if (
    states.some(
      (state) =>
        state.id !== current?.id &&
        !state.retired &&
        state.name.trim().toLocaleLowerCase() === normalized,
    )
  )
    return "Use a unique name for each active status.";
}

export function patchStatus(
  workflow: Lifecycle,
  id: string,
  patch: Partial<LifecycleState>,
): Lifecycle {
  const next = {
    ...workflow,
    states: workflow.states.map((state) => (state.id === id ? { ...state, ...patch } : state)),
  };
  if (workflow.transitions !== undefined) {
    // A terminal or retired status cannot be a source; retired destinations cannot be entered.
    next.transitions = workflow.transitions.filter(
      (edge) =>
        !((patch.retired || patch.terminal) && edge.from === id) &&
        !(patch.retired && edge.to === id),
    );
  }
  return next;
}

export function unrestricted(workflow: Lifecycle): Lifecycle {
  const { transitions: _, ...rest } = workflow;
  return rest;
}

export function workflowIssues(
  workflow: Lifecycle,
  fields: ProjectTaskConfiguration["fields"],
): string[] {
  const issues: string[] = [];
  if (!workflow.name.trim()) issues.push("Enter a workflow name.");
  const initial = workflow.states.find((state) => state.id === workflow.initialStateId);
  if (!initial || initial.retired) issues.push("Choose an active initial status.");
  const names = new Set<string>();
  const fieldIds = new Set(fields.map((field) => field.id));
  for (const state of workflow.states) {
    if (!state.name.trim()) issues.push("Enter a name for every status.");
    const name = state.name.trim().toLocaleLowerCase();
    if (!state.retired && names.has(name))
      issues.push(`“${state.name}” is used by more than one active status.`);
    if (!state.retired) names.add(name);
    if (!taskStatusValues.some((category) => category === state.category))
      issues.push(`Choose a native category for “${state.name}”.`);
    if (state.requiredFieldIds?.some((id) => !fieldIds.has(id)))
      issues.push(`“${state.name}” requires a field that is no longer available.`);
  }
  if (workflow.transitions !== undefined) {
    const edgeIds = new Set<string>();
    const states = new Map(workflow.states.map((state) => [state.id, state]));
    const outgoing = new Map<string, string[]>();
    for (const edge of workflow.transitions) {
      const source = states.get(edge.from);
      const target = states.get(edge.to);
      if (!source || !target) {
        issues.push("A transition refers to a status that is no longer available.");
        continue;
      }
      if (source.retired || target.retired)
        issues.push("Remove transitions to or from retired statuses.");
      if (source.terminal)
        issues.push(`Terminal status “${source.name}” cannot have outgoing transitions.`);
      const key = edgeId(edge.from, edge.to);
      if (edge.from === edge.to || edgeIds.has(key))
        issues.push("Remove duplicate transitions and transitions back to the same status.");
      edgeIds.add(key);
      if (!source.retired && !target.retired && !source.terminal) {
        const destinations = outgoing.get(edge.from);
        if (destinations) destinations.push(edge.to);
        else outgoing.set(edge.from, [edge.to]);
      }
    }
    const reachable = new Set(initial && !initial.retired ? [initial.id] : []);
    // Set iteration visits newly added statuses once, including paths through cycles.
    for (const id of reachable) {
      for (const next of outgoing.get(id) ?? []) reachable.add(next);
    }
    for (const state of workflow.states) {
      if (!state.retired && !reachable.has(state.id))
        issues.push(`“${state.name}” cannot be reached from the initial status.`);
    }
    if (workflow.transitions.some((edge) => edge.requiredFieldIds?.some((id) => !fieldIds.has(id))))
      issues.push("A transition requires a field that is no longer available.");
  }
  return [...new Set(issues)];
}

// History is scoped to workflow-owned properties. Undo must not overwrite a sibling editor's draft.
export function workflowSnapshot(value: ProjectTaskConfiguration) {
  return {
    lifecycles: value.catalog.lifecycles,
    assignments: Object.fromEntries(
      value.catalog.variants.map((variant) => [variant.id, variant.lifecycleId]),
    ),
    positions: value.positions,
  };
}
export type WorkflowSnapshot = ReturnType<typeof workflowSnapshot>;

export function restoreWorkflowSnapshot(
  value: ProjectTaskConfiguration,
  snapshot: WorkflowSnapshot,
): ProjectTaskConfiguration {
  return {
    ...value,
    positions: snapshot.positions,
    catalog: {
      ...value.catalog,
      lifecycles: snapshot.lifecycles,
      variants: value.catalog.variants.map((variant) => {
        if (!Object.hasOwn(snapshot.assignments, variant.id)) return variant;
        const { lifecycleId: _, ...rest } = variant;
        const lifecycleId = snapshot.assignments[variant.id];
        return lifecycleId ? { ...rest, lifecycleId } : rest;
      }),
    },
  };
}
