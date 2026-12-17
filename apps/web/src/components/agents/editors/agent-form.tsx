import type {
  AgentConfiguration,
  SaveAgentInput,
  UpdateAgentInput,
} from "@substrate/contracts/agents";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useId, useState } from "react";

import { ExecutionLimitFields } from "./execution-limit-fields";
import { InstructionsField } from "./instructions-field";
import { ModelPicker } from "@/components/agents/model-picker/model-picker";
import { HarnessSetup } from "@/components/agents/runtime/harness-setup";
import { RuntimeChoice } from "@/components/agents/runtime/runtime-choice";
import { useHarnessReadiness } from "@/components/agents/runtime/use-harness-readiness";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { FormTextField } from "@/components/forms/form-text-field";
import {
  SettingsCard,
  SettingsDetail,
  SettingsFooter,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { agentFields, limitsChanged } from "@/lib/agents/agent-fields";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";

const modelFields = [
  { key: "model", title: "Model", suffix: "model", description: undefined },
  {
    key: "memoryModel",
    title: "Memory model",
    suffix: "memory-model",
    description: "The model it uses to review and organize its memory.",
  },
] as const;

function definitionChanged(values: SaveAgentInput, saved: SaveAgentInput) {
  return (
    values.name !== saved.name ||
    values.harness !== saved.harness ||
    (values.model ?? undefined) !== (saved.model ?? undefined) ||
    (values.memoryModel ?? undefined) !== (saved.memoryModel ?? undefined) ||
    values.instructions !== saved.instructions ||
    values.maxConcurrentTurns !== saved.maxConcurrentTurns ||
    limitsChanged(values.executionLimits, saved.executionLimits) ||
    (values.substrateGuide ?? true) !== (saved.substrateGuide ?? true)
  );
}

/** The agent's harness, with a confirmation before a switch, since its setup stays behind. */
function RuntimeField({
  local,
  agentId,
  harness,
  disabled,
  onChange,
}: {
  local: boolean;
  agentId: string;
  harness: HarnessKind;
  disabled: boolean;
  onChange: (harness: HarnessKind) => void;
}) {
  const { readiness } = useHarnessReadiness(agentId, local);
  const [switching, setSwitching] = useState<HarnessKind>();
  const current = harnessLabel(harness);
  const next = switching && harnessLabel(switching);
  return (
    <div className="grid min-w-0 gap-3">
      <RuntimeChoice
        value={harness}
        readiness={readiness}
        disabled={disabled}
        onValueChange={(value) => value !== harness && setSwitching(value)}
      />
      {local && <HarnessSetup key={harness} harness={harness} agentId={agentId} />}
      {switching && (
        <ConfirmDialog
          title={`Switch to ${next}?`}
          description={`Skills and MCP servers are set up for each runtime, so the ones it has on ${current} don’t move to ${next}. Its model and memory model go back to ${next}’s defaults. Nothing changes until you save.`}
          confirmLabel={`Switch to ${next}`}
          onConfirm={() => {
            onChange(switching);
            setSwitching(undefined);
          }}
          onClose={() => setSwitching(undefined)}
        />
      )}
    </div>
  );
}

/** The agent's saved definition on its settings page. New agents use the new agent dialog. */
export function AgentForm({
  local,
  agent,
  pending,
  onSave,
  error: saveError,
  onResetError,
}: {
  local: boolean;
  agent: AgentConfiguration;
  pending: boolean;
  onSave: (input: UpdateAgentInput, options: { onSuccess: () => void }) => void;
  error?: Error | null;
  onResetError?: () => void;
}) {
  const error = saveError
    ? actionErrorMessage(saveError, "We couldn’t save this agent. Try again.")
    : undefined;
  const formId = useId();
  const defaultValues: SaveAgentInput = {
    name: agent.name,
    instructions: agent.instructions,
    harness: agent.harness,
    model: agent.model,
    memoryModel: agent.memoryModel,
    maxConcurrentTurns: agent.maxConcurrentTurns,
    enabled: agent.enabled,
    disabledApps: agent.disabledApps,
    substrateGuide: agent.substrateGuide,
    executionLimits: agent.executionLimits,
  };
  const form = useForm({
    defaultValues,
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: agentFields },
    onSubmit: ({ value }) => {
      if (pending) return;
      // Run settings and apps save on their own pages, so the form sends only its own fields.
      const fields = agentFields.parse(value);
      onSave(
        {
          id: agent.id,
          name: fields.name,
          instructions: fields.instructions,
          harness: fields.harness,
          model: fields.model ?? null,
          memoryModel: fields.memoryModel ?? null,
          maxConcurrentTurns: fields.maxConcurrentTurns,
          executionLimits: fields.executionLimits,
          substrateGuide: fields.substrateGuide,
        },
        { onSuccess: () => form.reset(value) },
      );
    },
  });
  return (
    <form.Subscribe
      selector={(state) =>
        [state.isSubmitting, definitionChanged(state.values, defaultValues)] as const
      }
    >
      {([isSubmitting, dirty]) => {
        const busy = pending || isSubmitting;
        const footer = (
          <SettingsFooter
            dirty={dirty}
            pending={busy}
            error={error}
            form={formId}
            onDiscard={() => {
              form.reset();
              onResetError?.();
            }}
          />
        );
        return (
          <div className="min-w-0">
            <form
              id={formId}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy) void form.handleSubmit();
              }}
            />
            <UnsavedChangesGuard
              dirty={dirty}
              description="Your changes to this agent’s settings aren’t saved."
              name={`Agent settings: ${agent.name}`}
              shouldBlock={({ next }) =>
                next.routeId !== "/_authenticated/_frame/_workspace/agents" ||
                !(next.search.agentId === agent.id && next.search.settings === "overview")
              }
            />
            <SettingsCard label="Agent details" footer={(dirty || busy || error) && footer}>
              <fieldset disabled={busy} className="min-w-0 divide-y">
                <SettingsDetail title="Name">
                  <form.Field name="name">
                    {(field) => (
                      <div className="min-w-0">
                        <FormTextField
                          field={field}
                          id={`${formId}-name`}
                          label="Agent name"
                          hideLabel
                          form={formId}
                          required
                          maxLength={200}
                          placeholder="For example: Release helper"
                        />
                      </div>
                    )}
                  </form.Field>
                </SettingsDetail>
                <SettingsDetail
                  title="Runtime"
                  description="The agent that does the work, on its home desktop."
                >
                  <form.Subscribe selector={(state) => state.values.harness}>
                    {(harness) => (
                      <RuntimeField
                        local={local}
                        agentId={agent.id}
                        harness={harness}
                        disabled={busy}
                        onChange={(next) => {
                          form.setFieldValue("harness", next);
                          form.setFieldValue("model", undefined);
                          form.setFieldValue("memoryModel", undefined);
                        }}
                      />
                    )}
                  </form.Subscribe>
                </SettingsDetail>
                {modelFields.map(({ key, title, description, suffix }) => (
                  <SettingsDetail key={key} title={title} description={description}>
                    <Field>
                      <div className="sr-only">
                        <FieldLabel htmlFor={`${formId}-${suffix}`}>{title}</FieldLabel>
                      </div>
                      <form.Subscribe
                        selector={({ values }) => [values.harness, values[key]] as const}
                      >
                        {([harness, model]) => (
                          <ModelPicker
                            local={local}
                            id={`${formId}-${suffix}`}
                            agentId={agent.id}
                            harness={harness}
                            model={model}
                            memory={key === "memoryModel"}
                            disabled={busy}
                            onChange={(value) => form.setFieldValue(key, value)}
                          />
                        )}
                      </form.Subscribe>
                    </Field>
                  </SettingsDetail>
                ))}
                <SettingsDetail title="Capacity">
                  <form.Field name="maxConcurrentTurns">
                    {(field) => (
                      <>
                        <SettingsToggle
                          id={`${formId}-unlimited`}
                          label="Unlimited concurrent turns"
                          description="Run as many conversations and memory reviews as needed. Each conversation runs one turn at a time."
                          checked={field.state.value === null}
                          disabled={busy}
                          onCheckedChange={(unlimited) =>
                            field.handleChange(unlimited ? null : (agent.maxConcurrentTurns ?? 3))
                          }
                        />
                        {field.state.value !== null && (
                          <Field>
                            <FieldLabel htmlFor={`${formId}-concurrency`}>
                              Max concurrent turns
                            </FieldLabel>
                            <Input
                              id={`${formId}-concurrency`}
                              type="number"
                              min={1}
                              step={1}
                              disabled={busy}
                              value={Number.isNaN(field.state.value) ? "" : field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(event) => field.handleChange(event.target.valueAsNumber)}
                              aria-invalid={!field.state.meta.isValid}
                              aria-describedby={`${formId}-concurrency-description`}
                            />
                            <FieldDescription id={`${formId}-concurrency-description`}>
                              Limits of 3 or more reserve one slot for direct requests. Lowering the
                              limit lets current turns finish.
                            </FieldDescription>
                            <FieldError errors={field.state.meta.errors} />
                          </Field>
                        )}
                      </>
                    )}
                  </form.Field>
                </SettingsDetail>
                <SettingsDetail title="Instructions">
                  <form.Subscribe
                    selector={(state) =>
                      [
                        state.values.harness,
                        state.values.name,
                        state.values.substrateGuide,
                      ] as const
                    }
                  >
                    {([harness, name, guide]) => (
                      <form.Field name="instructions">
                        {(field) => (
                          <InstructionsField
                            field={field}
                            label="Additional instructions (optional)"
                            harness={harness}
                            name={name}
                            agentId={agent.id}
                            rules={guide ?? true}
                          />
                        )}
                      </form.Field>
                    )}
                  </form.Subscribe>
                </SettingsDetail>
                <SettingsDetail title="Workspace guide">
                  <form.Field name="substrateGuide">
                    {(field) => (
                      <SettingsToggle
                        id={`${formId}-guide`}
                        label="Substrate guide"
                        description="Turn it off if the folder it works in has its own instructions."
                        checked={field.state.value ?? true}
                        disabled={busy}
                        onCheckedChange={field.handleChange}
                      />
                    )}
                  </form.Field>
                </SettingsDetail>
                <form.Field name="executionLimits">
                  {(field) => (
                    <ExecutionLimitFields
                      limits={field.state.value ?? agent.executionLimits}
                      onChange={field.handleChange}
                      onBlur={field.handleBlur}
                      disabled={busy}
                    />
                  )}
                </form.Field>
              </fieldset>
            </SettingsCard>
          </div>
        );
      }}
    </form.Subscribe>
  );
}
