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
  return metadata?.catalog.variants.find(
    (variant) =>
      variant.id === (metadata.selection?.variantId ?? metadata.catalog.defaultVariantId),
  );
}

export function variantLifecycle(catalog: VariantMetadata["catalog"], variant?: RecordVariant) {
  return catalog.lifecycles.find((lifecycle) => lifecycle.id === variant?.lifecycleId);
}

export function taskLifecycle(task: Task) {
  return task.variants && variantLifecycle(task.variants.catalog, taskVariant(task));
}

export function taskState(task: Task) {
  const lifecycle = taskLifecycle(task);
  return lifecycle?.states.find(
    (state) => state.id === (task.variants?.selection?.stateId ?? lifecycle.initialStateId),
  );
}

export function taskStateWrite(task: Task, stateId: string): VariantWrite | undefined {
  const metadata = task.variants;
  if (!configuredTask(metadata) || !metadata || !metadata.availableStateIds.includes(stateId))
    return;
  const state = taskLifecycle(task)?.states.find((candidate) => candidate.id === stateId);
  if (!state || state.retired || state.id === taskState(task)?.id) return;
  const lifecycle = taskLifecycle(task);
  const required = [
    ...(taskVariant(task)
      ?.fields.filter((field) => field.required)
      .map((field) => field.fieldId) ?? []),
    ...(state.requiredFieldIds ?? []),
    ...(lifecycle?.transitions?.find(
      (transition) => transition.from === taskState(task)?.id && transition.to === stateId,
    )?.requiredFieldIds ?? []),
  ];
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
  return taskLifecycle(task)?.states.find(
    (state) => state.category === "completed" && !!taskStateWrite(task, state.id),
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
  const required = new Set([
    ...(variant?.fields.filter((field) => field.required).map((field) => field.fieldId) ?? []),
    ...(lifecycle?.states.find((state) => state.id === stateId)?.requiredFieldIds ?? []),
  ]);
  return [...required].filter(
    (id) =>
      values[id] === undefined ||
      // oxlint-disable-next-line deslop/no-runtime-typeof -- Validated scalar fields need a type-specific empty-text check.
      (typeof values[id] === "string" && String(values[id]).trim() === "") ||
      // oxlint-disable-next-line deslop/no-runtime-typeof -- Numeric inputs can be temporarily incomplete while editing.
      (typeof values[id] === "number" && !Number.isFinite(values[id])),
  );
}

export function configuredTaskGroups(configuration: ProjectTaskConfiguration, tasks: Task[]) {
  const groups = configuration.catalog.lifecycles.flatMap((lifecycle) =>
    lifecycle.states
      .filter((state) => !state.retired || tasks.some((task) => taskState(task)?.id === state.id))
      .map((state) => ({
        id: state.id,
        name:
          configuration.catalog.lifecycles.length > 1
            ? `${lifecycle.name}: ${state.name}`
            : state.name,
        state,
        lifecycle,
        tasks: tasks.filter((task) => taskState(task)?.id === state.id),
      })),
  );
  const ungrouped = tasks.filter((task) => !groups.some((group) => group.tasks.includes(task)));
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
