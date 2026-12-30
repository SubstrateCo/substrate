import type {
  VariantMetadata,
  VariantWrite,
  RecordVariant,
  Lifecycle,
} from "@substrate/contracts/objects/variants";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import type { Task } from "../types";

export type ScalarValues = Partial<Record<string, string | number | boolean>>;

export function configuredTask(metadata?: VariantMetadata) {
  return !!metadata && metadata.revision > 0;
}

/** Project and task queries can refresh separately after a workflow edit. */
export function taskForView(task: Task, catalogRevision: number): Task {
  if (!task.variants || task.variants.revision === catalogRevision) return task;
  return { ...task, variants: undefined };
}

export function taskVariant(task: Task) {
  const metadata = task.variants;
  if (!metadata) return;
  const id = metadata.selection?.variantId ?? metadata.catalog.defaultVariantId;
  return metadata.catalog.variants.find((variant) => variant.id === id);
}

export function variantLifecycle(catalog: VariantMetadata["catalog"], variant?: RecordVariant) {
  return catalog.lifecycles.find((lifecycle) => lifecycle.id === variant?.lifecycleId);
}

export function taskLifecycle(task: Task) {
  return task.variants && variantLifecycle(task.variants.catalog, taskVariant(task));
}

export function taskState(task: Task) {
  return currentState(task, taskLifecycle(task));
}

function currentState(task: Task, lifecycle: Lifecycle | undefined) {
  const id = task.variants?.selection?.stateId ?? lifecycle?.initialStateId;
  return lifecycle?.states.find((state) => state.id === id);
}

function taskWorkflow(task: Task) {
  const variant = taskVariant(task);
  const lifecycle = task.variants && variantLifecycle(task.variants.catalog, variant);
  return { variant, lifecycle };
}

export function taskStateWrite(task: Task, stateId: string): VariantWrite | undefined {
  return stateWrite(task, stateId);
}

function stateWrite(
  task: Task,
  stateId: string,
  workflow?: ReturnType<typeof taskWorkflow>,
): VariantWrite | undefined {
  const metadata = task.variants;
  if (!configuredTask(metadata) || !metadata || !metadata.availableStateIds.includes(stateId))
    return;
  const { variant, lifecycle } = workflow ?? taskWorkflow(task);
  const state = lifecycle?.states.find((candidate) => candidate.id === stateId);
  const currentId = currentState(task, lifecycle)?.id;
  if (!state || state.retired || state.id === currentId) return;
  const required = requiredTaskFieldIds(variant, lifecycle, stateId, currentId);
  const values = new Map(Object.entries({ ...task, ...task.extensions?.values }));
  if (
    required.some((id) => {
      const value = values.get(id);
      return (
        value === undefined ||
        value === null ||
        // oxlint-disable-next-line deslop/no-runtime-typeof -- Validated scalar fields need a type-specific empty-text check.
        (typeof value === "string" && value.trim() === "")
      );
    })
  )
    return;
  return {
    stateId,
    expectedRevision: metadata.revision,
    expectedVersion: metadata.selection?.version ?? 0,
  };
}

export function quickCompletion(task: Task) {
  const workflow = taskWorkflow(task);
  return workflow.lifecycle?.states.find(
    (state) => state.category === "completed" && !!stateWrite(task, state.id, workflow),
  );
}

export function variantDefaults(variant?: RecordVariant): ScalarValues {
  return Object.fromEntries(
    (variant?.fields ?? []).flatMap((field) =>
      field.defaultValue === undefined ? [] : [[field.fieldId, field.defaultValue]],
    ),
  );
}

export function missingTaskFields(
  variant: RecordVariant | undefined,
  lifecycle: Lifecycle | undefined,
  stateId: string | undefined,
  values: ScalarValues,
) {
  return requiredTaskFieldIds(variant, lifecycle, stateId).filter(
    (id) =>
      values[id] === undefined ||
      // oxlint-disable-next-line deslop/no-runtime-typeof -- Validated scalar fields need a type-specific empty-text check.
      (typeof values[id] === "string" && String(values[id]).trim() === "") ||
      // oxlint-disable-next-line deslop/no-runtime-typeof -- Numeric inputs can be temporarily incomplete while editing.
      (typeof values[id] === "number" && !Number.isFinite(values[id])),
  );
}

export function requiredTaskFieldIds(
  variant: RecordVariant | undefined,
  lifecycle: Lifecycle | undefined,
  stateId: string | undefined,
  fromStateId?: string,
) {
  return [
    ...new Set([
      ...(variant?.fields.filter((field) => field.required).map((field) => field.fieldId) ?? []),
      ...(lifecycle?.states.find((state) => state.id === stateId)?.requiredFieldIds ?? []),
      ...(lifecycle?.transitions?.find(
        (transition) => transition.from === fromStateId && transition.to === stateId,
      )?.requiredFieldIds ?? []),
    ]),
  ];
}

export function configuredTaskGroups(configuration: ProjectTaskConfiguration, tasks: Task[]) {
  const byState = new Map<string, Task[]>();
  for (const lifecycle of configuration.catalog.lifecycles) {
    for (const state of lifecycle.states) byState.set(state.id, []);
  }
  const ungrouped: Task[] = [];
  for (const task of tasks) {
    const state = taskState(task);
    const group = state && byState.get(state.id);
    (group ?? ungrouped).push(task);
  }
  const groups = configuration.catalog.lifecycles.flatMap((lifecycle) =>
    lifecycle.states
      .filter((state) => !state.retired || byState.get(state.id)!.length)
      .map((state) => ({
        id: state.id,
        name:
          configuration.catalog.lifecycles.length > 1
            ? `${lifecycle.name}: ${state.name}`
            : state.name,
        state,
        lifecycle,
        tasks: byState.get(state.id)!,
      })),
  );
  if (ungrouped.length)
    groups.push({
      id: "unconfigured",
      name: "Other tasks",
      state: { id: "unconfigured", name: "Other tasks", category: "not_started" },
      lifecycle: {
        id: "unconfigured",
        name: "Other tasks",
        initialStateId: "unconfigured",
        states: [],
      },
      tasks: ungrouped,
    });
  return groups;
}

export function taskTypeGroups(configuration: ProjectTaskConfiguration, tasks: Task[]) {
  const variants = configuration.catalog.variants;
  const byType = Object.groupBy(tasks, (task) => {
    const id = taskVariant(task)?.id;
    return id && variants.some((variant) => variant.id === id) ? id : "unconfigured";
  });
  const groups = variants.map(({ id, name }) => ({ id, name, tasks: byType[id] ?? [] }));
  if (byType.unconfigured)
    groups.push({ id: "unconfigured", name: "Other tasks", tasks: byType.unconfigured });
  return groups;
}
