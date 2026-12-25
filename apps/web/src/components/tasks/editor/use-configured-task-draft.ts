import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { missingTaskFields, variantDefaults, variantLifecycle } from "../configured/task-runtime";
import type { TaskDraft } from "../types";
import { isScalarTaskField } from "@/components/objects/field-types";

export function useConfiguredTaskDraft(
  configuration: ProjectTaskConfiguration | undefined,
  editable: (id: string) => boolean,
  initialStateId?: string,
  initialVariantId?: string,
) {
  const [selected, setSelected] = useState<string>();
  const [chosenState, setChosenState] = useState<string>();
  const [edits, setEdits] = useState<Record<string, string | number | boolean | undefined>>({});
  const [invalid, setInvalid] = useState<string[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const enabled = !!configuration && configuration.catalogRevision > 0;
  const variants = configuration?.catalog.variants.filter((variant) => !variant.retired) ?? [];
  const variant =
    variants.find(
      (candidate) =>
        candidate.id === (selected ?? initialVariantId ?? configuration?.catalog.defaultVariantId),
    ) ?? variants.at(0);
  const lifecycle = configuration && variantLifecycle(configuration.catalog, variant);
  const states =
    lifecycle?.states.filter(
      (state) =>
        !state.retired &&
        (lifecycle.transitions === undefined || state.id === lifecycle.initialStateId),
    ) ?? [];
  const stateId =
    chosenState ??
    (states.some((state) => state.id === initialStateId)
      ? initialStateId
      : lifecycle?.initialStateId);
  const relationFieldIds = new Set(
    configuration?.fields.filter((field) => !isScalarTaskField(field)).map((field) => field.id),
  );
  const values: Record<string, string | number | boolean> = Object.fromEntries(
    Object.entries({ ...variantDefaults(variant), ...edits }).flatMap(([id, value]) =>
      value === undefined || relationFieldIds.has(id) || !editable(id) ? [] : [[id, value]],
    ),
  );
  return {
    enabled,
    editable,
    variants,
    variant,
    lifecycle,
    states,
    stateId,
    values,
    invalid,
    error,
    selectVariant: (id: string) => {
      setSelected(id);
      setChosenState(undefined);
      setEdits({});
      setInvalid([]);
      setError(null);
    },
    selectState: setChosenState,
    setValue: (id: string, value: string | number | boolean | undefined) =>
      setEdits((previous) => ({ ...previous, [id]: value })),
    write: (): Pick<TaskDraft, "variant" | "extensions"> | undefined => {
      const stateEdited = chosenState ?? initialStateId;
      if (Object.keys(edits).some((id) => !editable(id)) || (stateEdited && !editable("status"))) {
        setError(new Error("A field you edited is unavailable. Your draft has been kept."));
        return;
      }
      if (!configuration || !enabled) return {};
      const missing = missingTaskFields(variant, lifecycle, stateId, values);
      setInvalid(missing);
      if (missing.length) {
        setError(
          missing.some((id) => !editable(id))
            ? new Error("A required field is unavailable. Your draft has been kept.")
            : null,
        );
        return;
      }
      const schemaVersion = configuration.extensionSchemaVersion;
      if (Object.keys(values).length && !schemaVersion) {
        setError(
          new Error(
            "The task field schema is unavailable. Reload this project before creating a task.",
          ),
        );
        return;
      }
      setError(null);
      const result: Pick<TaskDraft, "variant" | "extensions"> = {
        variant: {
          variantId: variant?.id,
          stateId: editable("status") ? stateId : undefined,
          expectedRevision: configuration.catalogRevision,
          expectedVersion: 0,
        },
      };
      if (Object.keys(values).length && schemaVersion)
        result.extensions = {
          expectedSchemaVersion: schemaVersion,
          expectedVersion: 0,
          set: values,
        };
      return result;
    },
  };
}
