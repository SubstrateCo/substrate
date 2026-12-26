import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

export interface TaskVariantFields {
  projectId: string;
  selection: string | null;
  variants: { id: string; fields: string[] }[];
}

export function taskVariantFieldApplies(
  scope: TaskVariantFields | null | undefined,
  fieldId: string,
) {
  if (!scope) return true;
  if (!scope.variants.some((variant) => variant.fields.includes(fieldId))) return true;
  const selected =
    scope.selection ?? standardTaskConfiguration(scope.projectId).catalog.defaultVariantId;
  return scope.variants.some(
    (variant) => variant.id === selected && variant.fields.includes(fieldId),
  );
}
