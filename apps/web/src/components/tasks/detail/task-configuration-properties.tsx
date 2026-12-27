import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { requiredTaskFieldIds } from "../configured/task-runtime";
import type { Task, TaskDraft } from "../types";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { NotSet, Property, PropertyList } from "@/components/layout/record-section";
import { Checkbox } from "@/components/ui/checkbox";
import { Pressable } from "@/components/ui/pressable";
import { cn } from "cn";
import { X } from "lucide-react";
import { z } from "zod";

const scalarValue = z.union([z.string(), z.number(), z.boolean()]);
const inlineControl =
  "w-full min-w-0 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm hover:bg-row-hover focus:border-ring focus:bg-row-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";
const workflowTypeNote = "Workflow task types cannot be changed.";

export type TaskConfigurationMetadata = Pick<Task, "variants" | "extensions">;
export type TaskConfigurationPatch = Partial<TaskDraft>;

type Props = {
  task: TaskConfigurationMetadata & Partial<Omit<TaskDraft, "extensions">>;
  configuration: Pick<ProjectTaskConfiguration, "catalog" | "fields">;
  canEdit: boolean;
  pending: boolean;
  onChange: (patch: TaskConfigurationPatch) => void;
};

export function TaskTypeProperty({ task, configuration, canEdit, pending, onChange }: Props) {
  const metadata = task.variants;
  const catalog = metadata?.catalog ?? configuration.catalog;
  const variants = catalog.variants.filter(
    (variant) => !variant.retired || variant.id === metadata?.selection?.variantId,
  );
  if (variants.length < 2) return null;
  const value = metadata?.selection?.variantId;
  const selected = catalog.variants.find((variant) => variant.id === value);
  const conversionBlocked = !!selected?.lifecycleId;
  let control = selected?.name ?? <NotSet />;
  if (canEdit && metadata && !conversionBlocked) {
    control = (
      <OptionSelect
        value={value}
        options={variants.map((variant) => ({
          value: variant.id,
          label: variant.name,
          disabled: variant.retired,
        }))}
        disabled={pending}
        onChange={(variantId) => {
          if (variantId !== value)
            onChange({
              variant: {
                variantId,
                expectedRevision: metadata.revision,
                expectedVersion: metadata.selection?.version ?? 0,
              },
            });
        }}
        trigger={{ variant: "ghost", size: "sm", "aria-label": "Type" }}
      />
    );
  } else if (canEdit && conversionBlocked) {
    control = (
      <ActionTooltip label={workflowTypeNote}>
        <Pressable aria-description={workflowTypeNote}>{selected.name}</Pressable>
      </ActionTooltip>
    );
  }
  return (
    <PropertyList>
      <Property label="Type">{control}</Property>
    </PropertyList>
  );
}

export function TaskWorkflowProperty({ task, configuration, canEdit, pending, onChange }: Props) {
  const metadata = task.variants;
  const selection = metadata?.selection;
  const catalog = metadata?.catalog ?? configuration.catalog;
  const variant = catalog.variants.find((candidate) => candidate.id === selection?.variantId);
  const lifecycle = catalog.lifecycles.find((candidate) => candidate.id === variant?.lifecycleId);
  const currentId = selection?.stateId;
  if (!metadata || !lifecycle || !currentId) return null;
  if (!lifecycle.states.some((state) => state.id === currentId)) return null;
  const missing = (stateId: string) =>
    requiredTaskFieldIds(variant, lifecycle, stateId, currentId).filter((id) => {
      const value =
        task.extensions?.values[id] ?? Object.entries(task).find(([key]) => key === id)?.[1];
      return value === undefined || value === null || value === "";
    });
  const options = lifecycle.states
    .filter((state) => state.id === currentId || metadata.availableStateIds.includes(state.id))
    .map((state) => {
      const required = missing(state.id);
      return {
        value: state.id,
        label:
          required.length && state.id !== currentId
            ? `${state.name} · Requires ${required.map((id) => configuration.fields.find((field) => field.id === id)?.name ?? "an unavailable field").join(", ")}`
            : state.name,
        disabled: state.id !== currentId && (state.retired || required.length > 0),
      };
    });
  return (
    <PropertyList>
      <Property label="Status">
        {canEdit ? (
          <OptionSelect
            value={currentId}
            options={options}
            disabled={pending}
            onChange={(stateId) => {
              if (stateId !== currentId && !missing(stateId).length)
                onChange({
                  variant: {
                    stateId,
                    expectedRevision: metadata.revision,
                    expectedVersion: selection.version,
                  },
                });
            }}
            trigger={{ variant: "ghost", size: "sm", "aria-label": "Status" }}
          />
        ) : (
          (lifecycle.states.find((state) => state.id === currentId)?.name ?? <NotSet />)
        )}
      </Property>
    </PropertyList>
  );
}

export function TaskCustomField({
  field,
  ...props
}: Props & {
  field: ProjectTaskConfiguration["fields"][number];
}) {
  const { task, canEdit, pending, onChange } = props;
  const extensions = task.extensions;
  const stored = extensions?.values[field.id];
  const parsed = scalarValue.safeParse(stored);
  const value = parsed.success ? parsed.data : undefined;
  const [draft, setDraft] = useState(String(value ?? ""));
  const [previous, setPrevious] = useState(value);
  const [edited, setEdited] = useState(false);
  if (previous !== value && (!edited || draft === String(value ?? ""))) {
    setPrevious(value);
    setDraft(String(value ?? ""));
    setEdited(false);
  }
  const conflict = previous !== value && draft !== String(value ?? "");
  const cancel = () => {
    setPrevious(value);
    setDraft(String(value ?? ""));
    setEdited(false);
  };
  const edit = (next: string) => {
    setDraft(next);
    setEdited(true);
  };
  const catalog = task.variants?.catalog ?? props.configuration.catalog;
  const variant = catalog.variants.find(
    (candidate) => candidate.id === task.variants?.selection?.variantId,
  );
  const mentioned = catalog.variants.some((candidate) =>
    candidate.fields.some((item) => item.fieldId === field.id),
  );
  const applicable = !mentioned || variant?.fields.some((item) => item.fieldId === field.id);
  if (!applicable || !props.configuration.fields.some((item) => item.id === field.id)) return null;
  const save = (next: string | number | boolean | null) => {
    const unchanged = next === value || (next === null && value === undefined);
    const editable = canEdit && !pending && !conflict;
    if (!extensions || !editable || unchanged) return;
    onChange({
      extensions: {
        expectedSchemaVersion: extensions.schemaVersion,
        expectedVersion: extensions.version,
        ...(next === null ? { clear: [field.id] } : { set: { [field.id]: next } }),
      },
    });
  };
  let control =
    value === undefined ? (
      <NotSet />
    ) : (
      <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">{String(value)}</span>
    );
  if (canEdit && extensions) {
    if (field.type === "boolean") {
      control = (
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <Checkbox
            aria-label={field.name}
            checked={value === true}
            disabled={pending}
            onCheckedChange={(checked) => save(checked === true)}
          />
          {value !== undefined && (
            <RowActions label={`${field.name} actions`}>
              <RowAction
                label={`Clear ${field.name}`}
                disabled={pending}
                onClick={() => save(null)}
              >
                <X />
              </RowAction>
            </RowActions>
          )}
        </div>
      );
    } else if (field.type === "text") {
      control = (
        // oxlint-disable-next-line design/no-native-element -- Inline record content needs quiet native editing, not the permanent chrome of a form textarea.
        <textarea
          aria-label={field.name}
          aria-description="Enter to save. Shift+Enter for a new line. Escape to cancel."
          rows={1}
          wrap="soft"
          className={cn(inlineControl, "field-sizing-content min-h-8 resize-none wrap-anywhere")}
          value={draft}
          disabled={pending}
          onChange={(event) => edit(event.target.value)}
          onBlur={(event) =>
            save(event.currentTarget.value === "" ? null : event.currentTarget.value)
          }
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") cancel();
          }}
        />
      );
    } else {
      control = (
        // oxlint-disable-next-line design/no-native-element -- Keep this inline record value borderless at rest without changing standard task form inputs.
        <input
          aria-label={field.name}
          type="number"
          step="any"
          className={cn(inlineControl, "h-8")}
          value={draft}
          disabled={pending}
          onChange={(event) => edit(event.target.value)}
          onBlur={(event) => {
            if (!event.currentTarget.validity.valid) return;
            const next = event.currentTarget.value;
            if (next === "") save(null);
            else {
              const number = Number(next);
              if (Number.isFinite(number)) save(number);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              cancel();
            }
          }}
        />
      );
    }
  }
  return (
    <div className="group/row min-w-0">
      <PropertyList>
        {field.type === "text" ? (
          <div className="grid min-w-0 gap-1">
            <dt className="text-xs wrap-anywhere text-muted-foreground">{field.name}</dt>
            <dd className="min-w-0 text-sm wrap-anywhere">{control}</dd>
          </div>
        ) : (
          <Property label={field.name}>{control}</Property>
        )}
      </PropertyList>
      {conflict && (
        <p role="alert" className="text-sm text-destructive">
          This field changed elsewhere. Your draft is still here. Press Escape to load the latest
          value.
        </p>
      )}
    </div>
  );
}
