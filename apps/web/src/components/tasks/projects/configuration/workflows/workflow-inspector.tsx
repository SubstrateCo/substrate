import type { Lifecycle, LifecycleState } from "@substrate/contracts/objects/variants";
import { taskStatusLabels, taskStatusValues } from "@substrate/contracts/tasks";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useId, useState } from "react";

import { ConfigurationSelect } from "../configuration-select";
import {
  connectionIssue,
  edgeId,
  patchStatus,
  reconnectTransition,
  statusColors,
  type Transition,
} from "./workflow-model";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { GroupTitle } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Archive, Flag, RotateCcw, Trash2 } from "lucide-react";

export function WorkflowSelect(props: {
  label: string;
  value: string;
  disabled?: boolean;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <ConfigurationSelect
      {...props}
      width="fill"
      placeholder="Choose a status"
      options={props.options.map((option) => ({ id: option.value, name: option.label }))}
    />
  );
}

function RequiredFields({
  fields,
  value,
  disabled,
  onChange,
}: {
  fields: ProjectTaskConfiguration["fields"];
  value: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const id = useId();
  const required = new Set(value);
  const available = new Set(fields.map((field) => field.id));
  return (
    <FieldSet>
      <FieldLegend>Required fields</FieldLegend>
      {!!fields.length && (
        <p className="text-xs text-muted-foreground">
          Require a value before entry. False and zero count as values.
        </p>
      )}
      {!fields.length && (
        <p className="text-sm text-muted-foreground">
          Add custom fields in Task types to set requirements.
        </p>
      )}
      {[
        ...fields,
        ...value
          .filter((fieldId) => !available.has(fieldId))
          .map((id) => ({ id, name: "Unavailable field", type: undefined })),
      ].map((field) => (
        <Field key={field.id} orientation="horizontal">
          <Checkbox
            id={`${id}-${field.id}`}
            checked={required.has(field.id)}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onChange(
                checked === true && field.type !== undefined
                  ? [...new Set([...value, field.id])]
                  : value.filter((item) => item !== field.id),
              )
            }
          />
          <FieldContent>
            <FieldLabel htmlFor={`${id}-${field.id}`}>{field.name}</FieldLabel>
            <FieldDescription>
              {field.type ?? "Clear this requirement before saving."}
            </FieldDescription>
          </FieldContent>
        </Field>
      ))}
    </FieldSet>
  );
}

export function StatusInspector({
  workflow,
  state,
  fields,
  editable,
  onChange,
}: {
  workflow: Lifecycle;
  state: LifecycleState;
  fields: ProjectTaskConfiguration["fields"];
  editable: boolean;
  onChange: (workflow: Lifecycle) => void;
}) {
  const id = useId();
  const [retiring, setRetiring] = useState(false);
  const update = (patch: Partial<LifecycleState>) =>
    onChange(patchStatus(workflow, state.id, patch));
  const duplicateName =
    !state.retired &&
    workflow.states.some(
      (other) =>
        other.id !== state.id &&
        !other.retired &&
        other.name.trim().toLocaleLowerCase() === state.name.trim().toLocaleLowerCase(),
    );
  const initial = state.id === workflow.initialStateId;
  return (
    <div className="space-y-6">
      <GroupTitle
        title="Status details"
        description="Changes affect all task types using this workflow."
      />
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>Status name</FieldLabel>
        <Input
          id={`${id}-name`}
          value={state.name}
          disabled={!editable}
          maxLength={200}
          aria-invalid={!state.name.trim() || duplicateName}
          aria-describedby={!state.name.trim() || duplicateName ? `${id}-name-error` : undefined}
          onChange={(event) => update({ name: event.target.value })}
        />
        {(!state.name.trim() || duplicateName) && (
          <FieldError id={`${id}-name-error`}>
            {!state.name.trim()
              ? "Enter a status name."
              : "Use a unique name for each active status."}
          </FieldError>
        )}
      </Field>
      <WorkflowSelect
        label="Native category"
        value={state.category}
        disabled={!editable}
        options={taskStatusValues.map((category) => ({
          value: category,
          label: taskStatusLabels[category],
        }))}
        onChange={(category) => update({ category })}
      />
      <WorkflowSelect
        label="Status color"
        value={state.color ?? statusColors[0].value}
        disabled={!editable}
        options={[
          ...statusColors.map((color) => ({ value: color.value, label: color.name })),
          ...(state.color && !statusColors.some((color) => color.value === state.color)
            ? [{ value: state.color, label: "Custom color" }]
            : []),
        ]}
        onChange={(color) => update({ color })}
      />
      <div className="space-y-4">
        <Field orientation="horizontal">
          <Checkbox
            id={`${id}-initial`}
            checked={initial}
            disabled={!editable || state.retired || initial}
            onCheckedChange={(checked) => {
              if (checked) onChange({ ...workflow, initialStateId: state.id });
            }}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${id}-initial`}>
              <Flag className="size-3" />
              Initial status
            </FieldLabel>
            <FieldDescription>
              New tasks start here. Select another status to change the initial status.
            </FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <Checkbox
            id={`${id}-terminal`}
            checked={state.terminal ?? false}
            disabled={!editable || state.retired}
            onCheckedChange={(checked) => update({ terminal: checked === true })}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${id}-terminal`}>Terminal status</FieldLabel>
            <FieldDescription>
              Tasks cannot leave this status. Enabling this removes outgoing transitions.
            </FieldDescription>
          </FieldContent>
        </Field>
      </div>
      <RequiredFields
        fields={fields}
        value={state.requiredFieldIds ?? []}
        disabled={!editable}
        onChange={(requiredFieldIds) => update({ requiredFieldIds })}
      />
      <div className="space-y-2 border-t pt-4">
        {state.retired ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!editable}
            onClick={() => update({ retired: false })}
          >
            <RotateCcw />
            Restore status
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!editable || initial}
            onClick={() => setRetiring(true)}
          >
            <Archive />
            Retire status
          </Button>
        )}
        <p className="text-xs text-muted-foreground">
          {initial
            ? "Choose another initial status before retiring this one."
            : "Retired statuses keep existing tasks, but cannot receive new tasks."}
        </p>
      </div>
      {retiring && (
        <ConfirmDialog
          title={`Retire “${state.name}”?`}
          description="Existing tasks keep their status. Transitions to and from this status will be removed. You can restore the status later."
          confirmLabel="Retire status"
          onConfirm={() => {
            if (editable) update({ retired: true });
            setRetiring(false);
          }}
          onClose={() => setRetiring(false)}
        />
      )}
    </div>
  );
}

export function TransitionInspector({
  workflow,
  transition,
  fields,
  editable,
  onChange,
  onClose,
  onSelect,
}: {
  workflow: Lifecycle;
  transition: Transition;
  fields: ProjectTaskConfiguration["fields"];
  editable: boolean;
  onChange: (workflow: Lifecycle) => void;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [source, setSource] = useState(transition.from);
  const [target, setTarget] = useState(transition.to);
  const remaining = {
    ...workflow,
    transitions: workflow.transitions?.filter((edge) => edge !== transition),
  };
  const issue = connectionIssue(remaining, source, target);
  const changed = source !== transition.from || target !== transition.to;
  const from =
    workflow.states.find((state) => state.id === transition.from)?.name ?? "Unknown status";
  const to = workflow.states.find((state) => state.id === transition.to)?.name ?? "Unknown status";
  return (
    <div className="space-y-6">
      <GroupTitle
        title="Transition details"
        description="One-way. Add another transition for the return path."
      />
      <div className="space-y-4">
        <WorkflowSelect
          label="From status"
          value={source}
          disabled={!editable}
          options={workflow.states
            .filter((state) => !state.retired && !state.terminal)
            .map((state) => ({ value: state.id, label: state.name }))}
          onChange={setSource}
        />
        <WorkflowSelect
          label="To status"
          value={target}
          disabled={!editable}
          options={workflow.states
            .filter((state) => !state.retired)
            .map((state) => ({ value: state.id, label: state.name }))}
          onChange={setTarget}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!editable || !changed || !!issue}
          onClick={() => {
            const next = reconnectTransition(
              workflow,
              edgeId(transition.from, transition.to),
              source,
              target,
            );
            if (next !== workflow) {
              onChange(next);
              onSelect(edgeId(source, target));
            }
          }}
        >
          Update endpoints
        </Button>
        {changed && issue && (
          <p className="text-xs text-muted-foreground" role="status">
            {issue}
          </p>
        )}
      </div>
      <RequiredFields
        fields={fields}
        value={transition.requiredFieldIds ?? []}
        disabled={!editable}
        onChange={(requiredFieldIds) =>
          onChange({
            ...workflow,
            transitions: workflow.transitions?.map((edge) =>
              edge.from === transition.from && edge.to === transition.to
                ? { ...edge, requiredFieldIds }
                : edge,
            ),
          })
        }
      />
      <p className="text-xs text-muted-foreground">
        Status requirements also apply. Transition requirements apply only when using this path.
      </p>
      <Button
        type="button"
        variant="destructive-ghost"
        size="sm"
        disabled={!editable}
        onClick={() => setRemoving(true)}
      >
        <Trash2 />
        Remove transition
      </Button>
      {removing && (
        <ConfirmDialog
          title="Remove transition?"
          destructive
          description={`Tasks will no longer be able to move directly from “${from}” to “${to}”.`}
          confirmLabel="Remove transition"
          onClose={() => setRemoving(false)}
          onConfirm={() => {
            if (editable)
              onChange({
                ...workflow,
                transitions: workflow.transitions?.filter(
                  (edge) => edge.from !== transition.from || edge.to !== transition.to,
                ),
              });
            onClose();
          }}
        />
      )}
    </div>
  );
}
