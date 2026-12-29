import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { orderedTaskFields } from "../configured/field-order";
import type { useConfiguredTaskDraft } from "./use-configured-task-draft";
import { SelectField } from "@/components/forms/select-field";
import { isScalarTaskField } from "@/components/objects/field-types";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function ConfiguredTaskFields({
  configuration,
  draft,
  disabled,
}: {
  configuration: ProjectTaskConfiguration;
  draft: ReturnType<typeof useConfiguredTaskDraft>;
  disabled: boolean;
}) {
  const state = draft.lifecycle?.states.find((state) => state.id === draft.stateId);
  const requirements = new Map<string, boolean | undefined>();
  const optional = state?.requiredFieldIds ? false : undefined;
  for (const { fieldId, required } of draft.variant?.fields ?? []) {
    if (required || !requirements.has(fieldId)) requirements.set(fieldId, required || optional);
  }
  for (const id of state?.requiredFieldIds ?? []) requirements.set(id, true);
  const invalidIds = new Set(draft.invalid);
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-4 @sm:grid-cols-2">
      {draft.variants.length > 1 && (
        <SelectField
          label="Type"
          value={draft.variant?.id ?? ""}
          onChange={draft.selectVariant}
          options={draft.variants.map((variant) => ({ value: variant.id, label: variant.name }))}
        />
      )}
      {draft.editable("status") && draft.lifecycle && (
        <SelectField
          label="Status"
          value={draft.stateId ?? ""}
          onChange={draft.selectState}
          options={draft.states.map((state) => ({ value: state.id, label: state.name }))}
        />
      )}
      {orderedTaskFields(configuration.fields, draft.variant?.fields)
        .filter(
          (field) =>
            isScalarTaskField(field) && requirements.has(field.id) && draft.editable(field.id),
        )
        .map((field) => {
          const id = `task-field-${field.id}`;
          const required = requirements.get(field.id);
          const invalid = invalidIds.has(field.id);
          if (field.type === "boolean") {
            return (
              <Field key={field.id} orientation="horizontal" data-invalid={invalid || undefined}>
                <Checkbox
                  id={id}
                  checked={draft.values[field.id] === true}
                  aria-required={required}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? `${id}-error` : undefined}
                  onCheckedChange={(value) => draft.setValue(field.id, value === true)}
                />
                <FieldContent>
                  <FieldLabel htmlFor={id}>
                    {field.name}
                    {required ? " (required)" : ""}
                  </FieldLabel>
                  {invalid && (
                    <FieldError id={`${id}-error`}>
                      Enter {field.name.toLocaleLowerCase()}.
                    </FieldError>
                  )}
                </FieldContent>
              </Field>
            );
          }
          return (
            <Field key={field.id} data-invalid={invalid || undefined}>
              <FieldLabel htmlFor={id}>
                {field.name}
                {required ? " (required)" : ""}
              </FieldLabel>
              <Input
                id={id}
                type={field.type === "number" ? "number" : "text"}
                step={field.type === "number" ? "any" : undefined}
                value={String(draft.values[field.id] ?? "")}
                aria-required={required}
                aria-invalid={invalid}
                aria-describedby={invalid ? `${id}-error` : undefined}
                onChange={(event) => {
                  if (field.type === "number") {
                    draft.setValue(
                      field.id,
                      event.target.value === "" ? undefined : event.target.valueAsNumber,
                    );
                  } else draft.setValue(field.id, event.target.value);
                }}
              />
              {invalid && (
                <FieldError id={`${id}-error`}>Enter {field.name.toLocaleLowerCase()}.</FieldError>
              )}
            </Field>
          );
        })}
    </fieldset>
  );
}
