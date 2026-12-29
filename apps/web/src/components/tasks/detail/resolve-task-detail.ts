import type { VariantMetadata } from "@substrate/contracts/objects/variants";
import type { ProjectTaskConfiguration, TaskField } from "@substrate/contracts/tasks/configuration";

import { orderedTaskFields } from "../configured/field-order";
import { variantLifecycle } from "../configured/task-runtime";
import { isScalarTaskField } from "@/components/objects/field-types";

function taskLayout(configuration?: ProjectTaskConfiguration, variantId?: string) {
  // Revision zero is the implicit standard setup, not a customized sheet.
  if (!configuration || configuration.revision === 0) return;
  const selected = variantId ?? configuration.catalog.defaultVariantId;
  if (!selected) return;
  const id = configuration.layoutByVariant[selected];
  return configuration.layouts.find((layout) => layout.id === id);
}

export function resolveTaskDetail(
  configuration: ProjectTaskConfiguration | undefined,
  metadata: VariantMetadata | undefined,
  read: (id: string) => boolean,
  relationIds: string[],
) {
  const catalog = metadata?.catalog ?? configuration?.catalog;
  const selection = metadata?.selection;
  // A default layout does not grant membership in the default variant.
  const variant = catalog?.variants.find((item) => item.id === selection?.variantId);
  const membership = new Map<string, boolean>();
  for (const item of catalog?.variants ?? []) {
    for (const { fieldId } of item.fields) {
      membership.set(fieldId, item === variant || membership.get(fieldId) === true);
    }
  }
  const fieldNames = new Map<string, string>();
  const fallback = new Set(relationIds);
  const fields: { id: string; scalar?: TaskField; readable: boolean }[] = [];
  for (const field of orderedTaskFields(configuration?.fields ?? [], variant?.fields)) {
    const { id } = field;
    fallback.delete(id);
    if (membership.get(id) === false) continue;
    const readable = read(id);
    if (readable) fieldNames.set(id, field.name);
    // Keep scalar editors mounted across temporary access changes to preserve drafts.
    if (isScalarTaskField(field)) fields.push({ id, scalar: field, readable });
    else if (readable) fields.push({ id, readable });
  }
  for (const id of fallback) {
    if (!membership.has(id) && read(id)) fields.push({ id, readable: true });
  }

  // The project catalog and the task can refresh independently after a workflow change.
  const waitingForWorkflow =
    !!configuration?.catalogRevision && metadata?.revision !== configuration.catalogRevision;
  const lifecycle = catalog && variantLifecycle(catalog, variant);
  const state = lifecycle?.states.find((item) => item.id === selection?.stateId);
  const workflow =
    !waitingForWorkflow && metadata && metadata.revision > 0 && selection && lifecycle && state
      ? { metadata, selection, variant, lifecycle, state, fieldNames }
      : undefined;
  return {
    layout: taskLayout(configuration, selection?.variantId),
    catalog,
    variant,
    fields,
    workflow,
    waitingForWorkflow,
  };
}

export type TaskWorkflow = NonNullable<ReturnType<typeof resolveTaskDetail>["workflow"]>;
