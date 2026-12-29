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

function workflowOptions(
  items: readonly { id: string; name: string }[],
  selected: string | undefined,
  empty: string,
  unavailable: string,
) {
  const options = items.map(({ id, name }) => ({ value: id, label: name }));
  if (selected && !items.some((item) => item.id === selected))
    options.unshift({ value: selected, label: unavailable });
  return [{ value: "", label: empty }, ...options];
}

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
  const invalid = error ?? taskVariantDraftError(value, configuration);
  let configurationMessage: string | undefined;
  if (unavailable) configurationMessage = "Project task configuration is unavailable.";
  else if (!configuration) configurationMessage = "Loading project task configuration.";
  else if (configuration.catalogRevision <= 0)
    configurationMessage = "Publish a task workflow to filter by task type.";
  const locked = disabled || !!configurationMessage;
  const statesLocked = locked || !!invalid;
  const reviewed =
    value && configuration ? { ...value, expectedRevision: configuration.catalogRevision } : null;
  return (
    <FieldSet>
      <FieldLegend>Project task workflow</FieldLegend>
      <SelectField
        label="Task type (optional)"
        value={value?.variantId ?? ""}
        options={workflowOptions(
          variants,
          value?.variantId,
          "Use selected events",
          "Unavailable task type",
        )}
        disabled={locked}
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
      {configurationMessage && <FieldError errors={[{ message: configurationMessage }]} />}
      {invalid && <FieldError errors={[{ message: invalid }]} />}
      {value &&
        reviewed &&
        value.expectedRevision !== reviewed.expectedRevision &&
        !taskVariantDraftError(reviewed, configuration) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locked}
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
              options={workflowOptions(
                states,
                value[field],
                "Any state",
                "Unavailable workflow state",
              )}
              disabled={statesLocked}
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
              disabled={statesLocked}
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
