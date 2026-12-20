import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useId } from "react";

import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  taskVariantDraftError,
  type SubscriptionDraft,
} from "@/lib/agent-work/subscriptions/draft";

export function SubscriptionTaskVariant({
  configuration,
  unavailable,
  value,
  disabled,
  error,
  onChange,
}: {
  configuration?: ProjectTaskConfiguration;
  unavailable: boolean;
  value: SubscriptionDraft["taskVariant"];
  disabled: boolean;
  error?: string;
  onChange: (value: SubscriptionDraft["taskVariant"]) => void;
}) {
  const id = useId();
  const variants = configuration?.catalog.variants.filter((variant) => !variant.retired) ?? [];
  const selected = variants.find((variant) => variant.id === value?.variantId);
  const states =
    configuration?.catalog.lifecycles
      .find((lifecycle) => lifecycle.id === selected?.lifecycleId)
      ?.states.filter((state) => !state.retired) ?? [];
  const invalid = error ?? (value ? taskVariantDraftError(value, configuration) : undefined);
  const ready = !unavailable && !!configuration && configuration.catalogRevision > 0;
  const reviewed =
    value && configuration ? { ...value, expectedRevision: configuration.catalogRevision } : null;
  let configurationMessage = "Loading project task configuration.";
  if (unavailable) configurationMessage = "Project task configuration is unavailable.";
  else if (configuration) configurationMessage = "Publish a task workflow to filter by task type.";
  return (
    <FieldSet>
      <FieldLegend>Project task workflow</FieldLegend>
      <SelectField
        label="Task type (optional)"
        value={value?.variantId ?? ""}
        options={[
          { value: "", label: "Use selected events" },
          ...(value && !selected
            ? [{ value: value.variantId, label: "Unavailable task type" }]
            : []),
          ...variants.map((variant) => ({ value: variant.id, label: variant.name })),
        ]}
        disabled={disabled || !ready}
        onChange={(variantId) =>
          onChange(
            variantId && configuration
              ? {
                  variantId,
                  expectedRevision: configuration.catalogRevision,
                }
              : null,
          )
        }
      />
      {!ready && (
        <FieldError
          errors={[
            {
              message: configurationMessage,
            },
          ]}
        />
      )}
      {invalid && <FieldError errors={[{ message: invalid }]} />}
      {value &&
        reviewed &&
        value.expectedRevision !== reviewed.expectedRevision &&
        !taskVariantDraftError(reviewed, configuration) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !ready}
            onClick={() => onChange(reviewed)}
          >
            Use current workflow with these states
          </Button>
        )}
      {value && (
        <>
          {(["fromStateId", "toStateId"] as const).map((field) => (
            <SelectField
              key={field}
              label={
                field === "fromStateId"
                  ? "From workflow state (optional)"
                  : "To workflow state (optional)"
              }
              value={value[field] ?? ""}
              options={[
                { value: "", label: "Any state" },
                ...(value[field] && !states.some((state) => state.id === value[field])
                  ? [{ value: value[field]!, label: "Unavailable workflow state" }]
                  : []),
                ...states.map((state) => ({ value: state.id, label: state.name })),
              ]}
              disabled={disabled || !ready || !!invalid}
              onChange={(stateId) => {
                const next = { ...value };
                if (stateId) next[field] = stateId;
                else delete next[field];
                onChange(next);
              }}
            />
          ))}
          <Field orientation="horizontal">
            <Checkbox
              id={id}
              checked={value.changedTo === true}
              disabled={disabled || !ready || !!invalid}
              onCheckedChange={(checked) => {
                const next = { ...value };
                if (checked === true) next.changedTo = true;
                else delete next.changedTo;
                onChange(next);
              }}
            />
            <FieldContent>
              <FieldLabel htmlFor={id}>Only when changing to this task type</FieldLabel>
            </FieldContent>
          </Field>
        </>
      )}
    </FieldSet>
  );
}
