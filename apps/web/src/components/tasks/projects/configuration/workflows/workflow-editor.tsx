import type { Lifecycle, LifecycleState } from "@substrate/contracts/objects/variants";
import { taskStatusLabels, taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useContext, useId, useRef, useState } from "react";

import { UnavailableTaskFields } from "../unavailable-fields";
import { WorkflowCanvas, type WorkflowCanvasHandle } from "./workflow-canvas";
import { statusColorStyle } from "./workflow-color";
import { StatusInspector, TransitionInspector, WorkflowSelect } from "./workflow-inspector";
import {
  addTransition,
  autoPositions,
  canConnect,
  connectionIssue,
  edgeId,
  patchStatus,
  statusColors,
  unrestricted,
  workflowIssues,
} from "./workflow-model";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { GroupTitle } from "@/components/layout/settings";
import { isScalarTaskField } from "@/components/objects/field-types";
import { orderedTaskFields } from "@/components/tasks/configured/field-order";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { ArrowRight, CircleHelp, GitBranch, Plus, TriangleAlert } from "lucide-react";

type InspectorSelection =
  | { kind: "settings" }
  | { kind: "adding" }
  | { kind: "status"; statusId: string }
  | { kind: "edge"; edgeId: string };

export function WorkflowEditor({
  value,
  workflow,
  onChange,
}: {
  value: ProjectTaskConfiguration;
  workflow: Lifecycle;
  onChange: (value: ProjectTaskConfiguration) => void;
}) {
  const id = useId();
  const canvas = useRef<WorkflowCanvasHandle>(null);
  const [selection, setSelection] = useState<InspectorSelection>({ kind: "settings" });
  const [help, setHelp] = useState(false);
  const [detailsVisible, setDetailsVisible] = useState(true);
  const [confirmUnrestricted, setConfirmUnrestricted] = useState(false);
  const [keyboardAction, setKeyboardAction] = useState<"retire" | "remove">();
  const selectedStatus = selection.kind === "status" ? selection.statusId : undefined;
  const selectedEdge = selection.kind === "edge" ? selection.edgeId : undefined;
  const adding = selection.kind === "adding";
  const state = workflow.states.find((item) => item.id === selectedStatus);
  const transition = workflow.transitions?.find(
    (edge) => edgeId(edge.from, edge.to) === selectedEdge,
  );
  const unavailable = useContext(UnavailableTaskFields);
  const fields = orderedTaskFields(value.fields).filter(
    (field) => isScalarTaskField(field) && !unavailable.has(field.id),
  );
  const issues = workflowIssues(workflow, fields);
  const editWorkflow = (next: Lifecycle) => {
    if (!value.canEdit) return;
    onChange({
      ...value,
      catalog: {
        ...value.catalog,
        lifecycles: value.catalog.lifecycles.map((item) => (item.id === next.id ? next : item)),
      },
    });
  };
  const clear = () => setSelection({ kind: "settings" });
  const selectStatus = (statusId: string) => {
    setDetailsVisible(true);
    setSelection({ kind: "status", statusId });
  };
  const selectEdge = (transitionId: string) => {
    setDetailsVisible(true);
    setSelection({ kind: "edge", edgeId: transitionId });
  };
  return (
    <div
      className="@container/workflow overflow-hidden rounded-xl border bg-background"
      onKeyDown={(event) => {
        if (event.key === "Escape") canvas.current?.cancelConnection();
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          target.closest("input, textarea, select, [contenteditable=true], [role=combobox]")
        )
          return;
        if (event.key === "Escape") {
          clear();
          event.stopPropagation();
        }
        if ((event.key === "Delete" || event.key === "Backspace") && value.canEdit) {
          if (transition) {
            event.preventDefault();
            setKeyboardAction("remove");
          } else if (state && !state.retired && state.id !== workflow.initialStateId) {
            event.preventDefault();
            setKeyboardAction("retire");
          }
        }
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4 border-b p-4">
        <div className="w-64 max-w-full">
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>Workflow name</FieldLabel>
            <Input
              id={`${id}-name`}
              value={workflow.name}
              maxLength={200}
              disabled={!value.canEdit}
              aria-invalid={!workflow.name.trim()}
              aria-describedby={!workflow.name.trim() ? `${id}-name-error` : undefined}
              onChange={(event) => editWorkflow({ ...workflow, name: event.target.value })}
            />
            {!workflow.name.trim() && (
              <FieldError id={`${id}-name-error`}>Enter a workflow name.</FieldError>
            )}
          </Field>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-56">
            <WorkflowSelect
              label="Movement"
              value={workflow.transitions === undefined ? "unrestricted" : "restricted"}
              disabled={!value.canEdit}
              options={[
                { value: "unrestricted", label: "Unrestricted" },
                { value: "restricted", label: "Restricted" },
              ]}
              onChange={(mode) => {
                if (mode === "restricted") editWorkflow({ ...workflow, transitions: [] });
                else if (workflow.transitions?.length) setConfirmUnrestricted(true);
                else editWorkflow(unrestricted(workflow));
              }}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!value.canEdit}
            onClick={() => {
              setDetailsVisible(true);
              setSelection({ kind: "adding" });
            }}
          >
            <Plus />
            Add status
          </Button>
          <ActionTooltip label="Workflow help">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Workflow help"
              aria-expanded={help}
              onClick={() => setHelp(!help)}
            >
              <CircleHelp />
            </Button>
          </ActionTooltip>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={detailsVisible}
            aria-controls={`${id}-inspector`}
            onClick={() => setDetailsVisible(!detailsVisible)}
          >
            {detailsVisible ? "Hide details" : "Show details"}
          </Button>
        </div>
      </div>
      {help && (
        <div className="space-y-2 border-b bg-inset p-4 text-sm text-muted-foreground">
          <p>
            <strong className="font-medium text-foreground">Unrestricted:</strong> tasks can move
            between active statuses without transition lines. Terminal statuses cannot be left.
          </p>
          <p>
            <strong className="font-medium text-foreground">Restricted:</strong> tasks can use only
            the transitions you add. Connect mode uses source and destination cards. Handles support
            dragging or clicking an output then an input.
          </p>
          <p>Native categories keep boards, reports, and completion behavior consistent.</p>
          <p>
            Tab to a status or transition and press Enter to select it. Arrow keys move focused
            statuses. Delete retires a selected status or removes a selected transition after
            confirmation. Escape clears selection. ⌘/Ctrl Z undoes; ⌘/Ctrl Shift Z redoes outside
            text fields.
          </p>
        </div>
      )}
      <div className="flex min-w-0 flex-col @6xl/workflow:flex-row">
        <div className="min-w-0 flex-1">
          <WorkflowCanvas
            ref={canvas}
            workflow={workflow}
            positions={value.positions}
            editable={value.canEdit}
            selectedStatus={selectedStatus}
            selectedEdge={selectedEdge}
            onStatus={selectStatus}
            onEdge={selectEdge}
            onClear={clear}
            onWorkflow={editWorkflow}
            onPositions={(positions) => {
              if (value.canEdit) onChange({ ...value, positions });
            }}
          />
          <div className="border-t p-4">
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm">
                  Keyboard and manual controls
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="space-y-4 pt-4">
                  <div
                    className="flex flex-wrap items-center gap-2"
                    role="group"
                    aria-label="Select a workflow status"
                  >
                    {workflow.states.map((item) => (
                      <Button
                        key={item.id}
                        type="button"
                        variant="outline"
                        size="xs"
                        aria-pressed={selectedStatus === item.id}
                        onClick={() => selectStatus(item.id)}
                      >
                        {/* oxlint-disable shadcn/no-inline-styles -- This helper sets only a CSS custom property for the saved, user-selected status color. */}
                        <span
                          className="size-2 rounded-full bg-(--workflow-status-color)"
                          style={statusColorStyle(item.color)}
                          aria-hidden
                        />
                        {/* oxlint-enable shadcn/no-inline-styles */}
                        {item.name || "Untitled status"}
                        {item.retired && " · Retired"}
                        {!item.retired && item.id === workflow.initialStateId && " · Initial"}
                      </Button>
                    ))}
                  </div>
                  {workflow.transitions !== undefined && (
                    <TransitionList
                      workflow={workflow}
                      editable={value.canEdit}
                      selectedId={selectedEdge}
                      onSelect={selectEdge}
                      onChange={editWorkflow}
                    />
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </div>
        </div>
        <aside
          id={`${id}-inspector`}
          hidden={!detailsVisible}
          className="min-w-0 border-t p-4 @6xl/workflow:w-72 @6xl/workflow:shrink-0 @6xl/workflow:border-t-0 @6xl/workflow:border-l"
          aria-label="Workflow inspector"
        >
          <div className="mb-4">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-pressed={!state && !transition && !adding}
              onClick={clear}
            >
              Workflow settings
            </Button>
          </div>
          {adding && (
            <NewStatus
              workflow={workflow}
              editable={value.canEdit}
              onAdd={(next, statusId) => {
                const positions = autoPositions(next);
                onChange({
                  ...value,
                  positions: { ...value.positions, [statusId]: positions[statusId]! },
                  catalog: {
                    ...value.catalog,
                    lifecycles: value.catalog.lifecycles.map((item) =>
                      item.id === next.id ? next : item,
                    ),
                  },
                });
                selectStatus(statusId);
              }}
              onCancel={clear}
            />
          )}
          {!adding && state && (
            <StatusInspector
              key={state.id}
              workflow={workflow}
              state={state}
              fields={fields}
              editable={value.canEdit}
              onChange={editWorkflow}
            />
          )}
          {!adding && !state && transition && (
            <TransitionInspector
              key={selectedEdge}
              workflow={workflow}
              transition={transition}
              fields={fields}
              editable={value.canEdit}
              onChange={editWorkflow}
              onClose={clear}
              onSelect={selectEdge}
            />
          )}
          {!adding && !state && !transition && (
            <WorkflowSettings value={value} workflow={workflow} onChange={onChange} />
          )}
        </aside>
      </div>
      {!!issues.length && (
        <div className="border-t bg-inset p-4" aria-live="polite">
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm">
                <TriangleAlert />
                {issues.length} {issues.length === 1 ? "item" : "items"} to review
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="mt-2 list-disc space-y-1 pl-6 text-sm text-muted-foreground">
                {issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        </div>
      )}
      {confirmUnrestricted && (
        <ConfirmDialog
          title="Allow unrestricted movement?"
          description="This removes all transition lines and their requirements. Status entry requirements and terminal statuses still apply. You can undo this change before saving."
          destructive
          confirmLabel="Remove transition rules"
          onClose={() => setConfirmUnrestricted(false)}
          onConfirm={() => {
            editWorkflow(unrestricted(workflow));
            setConfirmUnrestricted(false);
            clear();
          }}
        />
      )}
      {keyboardAction && (
        <ConfirmDialog
          title={keyboardAction === "remove" ? "Remove transition?" : `Retire “${state?.name}”?`}
          description={
            keyboardAction === "remove"
              ? "Tasks will no longer be able to use this direct path."
              : "Existing tasks keep their status. Transitions to and from this status will be removed."
          }
          destructive={keyboardAction === "remove"}
          confirmLabel={keyboardAction === "remove" ? "Remove transition" : "Retire status"}
          onClose={() => setKeyboardAction(undefined)}
          onConfirm={() => {
            if (keyboardAction === "remove" && transition)
              editWorkflow({
                ...workflow,
                transitions: workflow.transitions?.filter((edge) => edge !== transition),
              });
            if (keyboardAction === "retire" && state && state.id !== workflow.initialStateId)
              editWorkflow(patchStatus(workflow, state.id, { retired: true }));
            setKeyboardAction(undefined);
            clear();
          }}
        />
      )}
    </div>
  );
}

function WorkflowSettings({
  value,
  workflow,
  onChange,
}: {
  value: ProjectTaskConfiguration;
  workflow: Lifecycle;
  onChange: (value: ProjectTaskConfiguration) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-6">
      <FieldSet>
        <FieldLegend>Task types using this workflow</FieldLegend>
        <p className="text-xs text-muted-foreground">
          Assigning a task type replaces its current workflow. Existing records may need a status
          mapping when you save.
        </p>
        {value.catalog.variants
          .filter((variant) => !variant.retired)
          .map((variant) => {
            const current = value.catalog.lifecycles.find(
              (item) => item.id === variant.lifecycleId,
            );
            return (
              <Field key={variant.id} orientation="horizontal">
                <Checkbox
                  id={`${id}-${variant.id}`}
                  checked={variant.lifecycleId === workflow.id}
                  disabled={!value.canEdit}
                  onCheckedChange={(checked) => {
                    if (!value.canEdit) return;
                    onChange({
                      ...value,
                      catalog: {
                        ...value.catalog,
                        variants: value.catalog.variants.map((item) => {
                          if (item.id !== variant.id) return item;
                          const { lifecycleId: _, ...rest } = item;
                          return checked === true ? { ...rest, lifecycleId: workflow.id } : rest;
                        }),
                      },
                    });
                  }}
                />
                <FieldContent>
                  <FieldLabel htmlFor={`${id}-${variant.id}`}>{variant.name}</FieldLabel>
                  {current && current.id !== workflow.id && (
                    <FieldDescription>Currently: {current.name}</FieldDescription>
                  )}
                </FieldContent>
              </Field>
            );
          })}
        {!value.catalog.variants.some((variant) => !variant.retired) && (
          <p className="text-sm text-muted-foreground">Create a task type to use this workflow.</p>
        )}
      </FieldSet>
    </div>
  );
}

function NewStatus({
  workflow,
  editable,
  onAdd,
  onCancel,
}: {
  workflow: Lifecycle;
  editable: boolean;
  onAdd: (next: Lifecycle, id: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<TaskStatus>("not_started");
  const [submitted, setSubmitted] = useState(false);
  const duplicate = workflow.states.some(
    (state) =>
      !state.retired && state.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
  );
  let error: string | undefined;
  if (!name.trim()) error = "Enter a status name.";
  else if (duplicate) error = "Use a unique name for each active status.";
  const add = () => {
    setSubmitted(true);
    if (error || !editable) return;
    const state: LifecycleState = {
      id: crypto.randomUUID(),
      name: name.trim(),
      category,
      color: statusColors[0].value,
      terminal: category === "completed" || category === "canceled",
    };
    onAdd({ ...workflow, states: [...workflow.states, state] }, state.id);
  };
  return (
    <div
      className="space-y-4"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          event.stopPropagation();
          add();
        }
      }}
    >
      <GroupTitle title="New status" />
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>Status name</FieldLabel>
        <Input
          id={`${id}-name`}
          autoFocus
          maxLength={200}
          value={name}
          disabled={!editable}
          aria-invalid={submitted && !!error}
          aria-describedby={submitted && error ? `${id}-error` : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        {submitted && error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      </Field>
      <WorkflowSelect
        label="Native category"
        value={category}
        disabled={!editable}
        onChange={(value) => {
          const next = taskStatusValues.find((status) => status === value);
          if (next) setCategory(next);
        }}
        options={taskStatusValues.map((status) => ({
          value: status,
          label: taskStatusLabels[status],
        }))}
      />
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" disabled={!editable} onClick={add}>
          Create status
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function TransitionList({
  workflow,
  editable,
  selectedId,
  onSelect,
  onChange,
}: {
  workflow: Lifecycle;
  editable: boolean;
  selectedId?: string;
  onSelect: (id: string) => void;
  onChange: (workflow: Lifecycle) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const active = workflow.states.filter((state) => !state.retired);
  const source =
    active.find((state) => state.id === from && !state.terminal)?.id ??
    active.find((state) => !state.terminal)?.id ??
    "";
  const target =
    active.find((state) => state.id === to && state.id !== source)?.id ??
    active.find((state) => state.id !== source)?.id ??
    "";
  const valid = canConnect(workflow, source, target);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <GitBranch className="size-4 text-muted-foreground" />
        <Heading level={4} variant="label">
          Transitions
        </Heading>
      </div>
      {workflow.transitions?.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Workflow transitions">
          {workflow.transitions.map((edge) => {
            const fromName =
              workflow.states.find((state) => state.id === edge.from)?.name ?? "Unknown";
            const toName = workflow.states.find((state) => state.id === edge.to)?.name ?? "Unknown";
            return (
              <li key={edgeId(edge.from, edge.to)}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={selectedId === edgeId(edge.from, edge.to)}
                  aria-label={`Edit transition from ${fromName} to ${toName}`}
                  onClick={() => onSelect(edgeId(edge.from, edge.to))}
                >
                  {fromName}
                  <ArrowRight />
                  {toName}
                  {!!edge.requiredFieldIds?.length && (
                    <span className="text-xs text-muted-foreground">
                      ({edge.requiredFieldIds.length} required)
                    </span>
                  )}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          No transitions yet. Tasks cannot change status until you add a path.
        </p>
      )}
      {editable && (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" size="sm">
              <Plus />
              Add transition manually
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="space-y-4 pt-4">
              <div className="flex flex-wrap items-end gap-2">
                <div className="w-48">
                  <WorkflowSelect
                    label="From status"
                    value={source}
                    onChange={setFrom}
                    options={active
                      .filter((state) => !state.terminal)
                      .map((state) => ({ value: state.id, label: state.name }))}
                  />
                </div>
                <div className="w-48">
                  <WorkflowSelect
                    label="To status"
                    value={target}
                    onChange={setTo}
                    options={active
                      .filter((state) => state.id !== source)
                      .map((state) => ({ value: state.id, label: state.name }))}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!valid}
                  onClick={() => {
                    onChange(addTransition(workflow, source, target));
                    onSelect(edgeId(source, target));
                  }}
                >
                  <Plus />
                  Add transition
                </Button>
              </div>
              {!valid && (
                <p className="text-xs text-muted-foreground" role="status">
                  {connectionIssue(workflow, source, target)}
                </p>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}
