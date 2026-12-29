import type {
  AgentConfiguration,
  SaveAgentInput,
  UpdateAgentInput,
} from "@substrate/contracts/agents";
import { NetworkError } from "@substrate/contracts/http-result";

import { useForm, useSelector } from "@tanstack/react-form";

import { useEffect, useId, useRef, useState } from "react";

import { InstructionsField } from "./instructions-field";
import { ModelPicker } from "@/components/agents/model-picker/model-picker";
import { RuntimeField } from "@/components/agents/runtime/runtime-choice";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { FormTextField } from "@/components/forms/form-text-field";
import { LabeledField } from "@/components/forms/labeled-field";
import {
  SettingsCard,
  SettingsDetail,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings";
import { agentFields } from "@/lib/agents/agent-fields";
import { Check } from "lucide-react";
import { toast } from "sonner";

const modelFields = [
  { key: "model", title: "Model", suffix: "model", description: undefined },
  {
    key: "memoryModel",
    title: "Memory model",
    suffix: "memory-model",
    description: "The model it uses to review and organize its memory.",
  },
] as const;

const scalarKeys = ["harness", "model", "memoryModel", "instructions"] as const;

function definitionChanged(values: SaveAgentInput, saved: SaveAgentInput) {
  return (
    values.name.trim() !== saved.name.trim() ||
    scalarKeys.some((key) => (values[key] ?? undefined) !== (saved[key] ?? undefined)) ||
    (values.substrateGuide ?? true) !== (saved.substrateGuide ?? true)
  );
}

/** The agent's saved definition on its settings page. New agents use the new agent dialog. */
export function useAgentForm(props: {
  local: boolean;
  agent: AgentConfiguration;
  pending: boolean;
  onSave: (input: UpdateAgentInput) => Promise<void>;
}) {
  const { agent } = props;
  const formId = useId();
  const defaultValues: SaveAgentInput = {
    name: agent.name,
    instructions: agent.instructions,
    harness: agent.harness,
    model: agent.model,
    memoryModel: agent.memoryModel,
    enabled: agent.enabled,
    disabledApps: agent.disabledApps,
    substrateGuide: agent.substrateGuide,
  };
  const form = useForm({
    defaultValues,
    validators: { onChange: agentFields },
  });
  const values = useSelector(form.store, (state) => state.values);
  const valid = useSelector(form.store, (state) => state.isValid);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const active = useRef<Promise<boolean> | undefined>(undefined);
  const saved = useRef(defaultValues);
  const dirty = saving || definitionChanged(values, defaultValues);
  const pendingLabel = !failed && (saving || valid) ? "Saving…" : "Unsaved changes";
  useEffect(() => {
    if (!dirty) saved.current = values;
  }, [dirty, values, saved]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      toast.dismiss(formId);
    },
    [formId],
  );

  // Read the live draft after each response. A revert during a write is itself a new edit.
  async function persist() {
    while (definitionChanged(form.state.values, saved.current)) {
      const draft = form.state.values;
      const parsed = agentFields.safeParse(draft);
      if (!parsed.success) return false;
      const fields = parsed.data;
      const previous = saved.current;
      const switchHarness = fields.harness !== previous.harness;
      const input: UpdateAgentInput = { id: agent.id };
      if (fields.name !== previous.name.trim()) input.name = fields.name;
      if (draft.instructions !== previous.instructions) input.instructions = fields.instructions;
      if (switchHarness) input.harness = fields.harness;
      if (switchHarness || draft.model !== previous.model) input.model = fields.model ?? null;
      if (switchHarness || draft.memoryModel !== previous.memoryModel)
        input.memoryModel = fields.memoryModel ?? null;
      if (fields.substrateGuide !== (previous.substrateGuide ?? true))
        input.substrateGuide = fields.substrateGuide;
      setSaving(true);
      await props.onSave(input);
      saved.current = draft;
    }
    return true;
  }

  const flush = function flush() {
    clearTimeout(timer.current);
    if (active.current) return active.current;
    setFailed(false);
    active.current = persist()
      .then((success) => {
        if (success) toast.dismiss(formId);
        return success;
      })
      .catch((cause) => {
        setFailed(true);
        const message =
          cause instanceof NetworkError
            ? "Couldn’t reach the server."
            : actionErrorMessage(cause, "Couldn’t save changes.");
        toast.error(message, {
          id: formId,
          duration: Infinity,
          classNames: {
            toast: "py-3!",
            content: "basis-0!",
            closeButton: "top-1/2! -translate-y-1/2",
          },
          action: {
            label: "Retry",
            onClick: (event) => {
              event.preventDefault();
              void flush();
            },
          },
        });
        return false;
      })
      .finally(() => {
        active.current = undefined;
        setSaving(false);
      });
    return active.current;
  };

  const textListeners = {
    onChange: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), 750);
    },
    onBlur: () => void flush(),
  };

  const status = (
    <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
      {!dirty && <Check className="size-3.5" aria-hidden />}
      {dirty ? pendingLabel : "Saved"}
    </span>
  );
  const fields = (
    <>
      <UnsavedChangesGuard
        dirty={dirty}
        name={`Agent settings: ${agent.name}`}
        description="Your changes to this agent’s settings aren’t saved."
        shouldBlock={async ({ next }) => {
          if (
            next.routeId === "/_authenticated/_frame/_workspace/agents" &&
            next.search.agentId === agent.id &&
            next.search.settings === "overview"
          )
            return false;
          return !(await flush());
        }}
      />
      <SettingsSection title="Agent details">
        <SettingsCard divided>
          <SettingsDetail title="Name">
            <form.Field name="name" listeners={textListeners}>
              {(field) => (
                <div className="min-w-0">
                  <FormTextField
                    field={field}
                    id={`${formId}-name`}
                    label="Agent name"
                    hideLabel
                    required
                    maxLength={200}
                    placeholder="For example: Release helper"
                  />
                </div>
              )}
            </form.Field>
          </SettingsDetail>
          <SettingsDetail title="Instructions">
            <form.Field name="instructions" listeners={textListeners}>
              {(field) => (
                <InstructionsField
                  field={field}
                  label="Additional instructions (optional)"
                  hideLabel
                  harness={values.harness}
                  name={values.name}
                  agentId={agent.id}
                  rules={values.substrateGuide ?? true}
                />
              )}
            </form.Field>
          </SettingsDetail>
          <SettingsToggle
            id={`${formId}-guide`}
            label="Workspace guide"
            description="Include Substrate’s instructions for working in this workspace."
            checked={values.substrateGuide ?? true}
            disabled={props.pending}
            onCheckedChange={(checked) => {
              form.setFieldValue("substrateGuide", checked);
              void flush();
            }}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Runtime">
        <SettingsCard divided>
          <SettingsDetail title="Harness" description="Runs the agent on its home desktop.">
            <RuntimeField
              local={props.local}
              agentId={agent.id}
              value={values.harness}
              disabled={props.pending || saving || !valid}
              onChange={(next) => {
                form.setFieldValue("harness", next);
                form.setFieldValue("model", undefined);
                form.setFieldValue("memoryModel", undefined);
                void flush();
              }}
            />
          </SettingsDetail>
          {modelFields.map(({ key, title, description, suffix }) => (
            <SettingsDetail key={key} title={title} description={description}>
              <LabeledField
                id={`${formId}-${suffix}`}
                label={title}
                hideLabel
                renderControl={({ id }) => (
                  <ModelPicker
                    local={props.local}
                    id={id}
                    agentId={agent.id}
                    harness={values.harness}
                    model={values[key]}
                    memory={key === "memoryModel"}
                    disabled={props.pending}
                    onChange={(value) => {
                      form.setFieldValue(key, value);
                      void flush();
                    }}
                  />
                )}
              />
            </SettingsDetail>
          ))}
        </SettingsCard>
      </SettingsSection>
    </>
  );
  return { status, fields };
}
