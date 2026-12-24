import type { ProjectTaskConfiguration, TaskField } from "@substrate/contracts/tasks/configuration";

export function addTaskField(
  value: ProjectTaskConfiguration,
  field: TaskField,
): ProjectTaskConfiguration {
  const defaultId = value.catalog.defaultVariantId ?? value.catalog.variants[0]!.id;
  return {
    ...value,
    fields: [...value.fields, field],
    catalog: {
      ...value.catalog,
      variants: value.catalog.variants.map((variant) =>
        variant.id === defaultId
          ? { ...variant, fields: [...variant.fields, { fieldId: field.id }] }
          : variant,
      ),
    },
  };
}

export function changeTaskFieldType(
  value: ProjectTaskConfiguration,
  next: TaskField,
): ProjectTaskConfiguration {
  if (taskFieldHasDefaults(value, next.id)) return value;
  return {
    ...value,
    fields: value.fields.map((field) => (field.id === next.id ? next : field)),
  };
}

export function taskFieldHasDefaults(value: ProjectTaskConfiguration, fieldId: string) {
  return value.catalog.variants.some((variant) =>
    variant.fields.some((field) => field.fieldId === fieldId && field.defaultValue !== undefined),
  );
}
