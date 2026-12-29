import { agentLimits, type UpdateAgentInput } from "@substrate/contracts/agents";
import {
  externalAssistantLimits,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import { InstructionsField } from "@/components/agents/editors/instructions-field";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { SettingsCard, SettingsDetail, SettingsFooter } from "@/components/layout/settings";
import { Field, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

type Draft = { name: string; label: string; instructions: string };
type Edits = Partial<Record<keyof Draft, { value: string; base: string }>>;

const draftOf = (assistant: ExternalAssistantConfiguration): Draft => ({
  name: assistant.name,
  label: assistant.label ?? "",
  instructions: assistant.instructions,
});

/** Only the changed fields. An empty label removes it. */
function changes(draft: Draft, saved: Draft, id: string): UpdateAgentInput | null {
  const input: UpdateAgentInput = { id };
  if (draft.name.trim() !== saved.name) input.name = draft.name.trim();
  if (draft.label.trim() !== saved.label) input.label = draft.label.trim() || null;
  if (draft.instructions !== saved.instructions) input.instructions = draft.instructions;
  return Object.keys(input).length > 1 ? input : null;
}

function reconcileEdits(saved: Draft, edits: Edits) {
  const draft = { ...saved };
  let remaining = edits;
  let conflict = false;
  for (const field of ["name", "label", "instructions"] as const) {
    const edit = edits[field];
    if (!edit) continue;
    const normalized = field === "instructions" ? edit.value : edit.value.trim();
    const changed = saved[field] !== edit.base;
    if (saved[field] === edit.value || (changed && saved[field] === normalized)) {
      if (remaining === edits) remaining = { ...edits };
      delete remaining[field];
      continue;
    }
    draft[field] = edit.value;
    if (changed) conflict = true;
  }
  return { draft, conflict, remaining };
}

/** The assistant's name, account label and instructions, saved together. */
export function AssistantDetailsForm({
  assistant,
  pending,
  error,
  onSave,
  onResetError,
}: {
  assistant: ExternalAssistantConfiguration;
  pending: boolean;
  error: Error | null;
  onSave: (input: UpdateAgentInput) => void;
  onResetError: () => void;
}) {
  const formId = useId();
  const saved = draftOf(assistant);
  const [edits, setEdits] = useState<Edits>({});
  const { draft, conflict, remaining } = reconcileEdits(saved, edits);
  if (remaining !== edits) setEdits(remaining);
  const input = changes(draft, saved, assistant.id);
  const nameMissing = !draft.name.trim();
  const edit = (field: keyof Draft) => (value: string) => {
    onResetError();
    setEdits((current) => ({
      ...current,
      [field]: { value, base: current[field]?.base ?? saved[field] },
    }));
  };
  const footer = (
    <SettingsFooter
      dirty={!!input}
      pending={pending}
      error={
        conflict
          ? "These details changed elsewhere. Your draft is still here. Discard it to load the latest details."
          : error && actionErrorMessage(error, "We couldn't save this assistant. Try again.")
      }
      form={formId}
      onDiscard={() => {
        setEdits({});
        onResetError();
      }}
    />
  );
  return (
    <form
      id={formId}
      noValidate
      className="min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        const blocked = pending || nameMissing || conflict;
        if (!blocked && input) onSave(input);
      }}
    >
      <UnsavedChangesGuard
        dirty={!!input}
        description="Your changes to this assistant's name, account label or instructions aren't saved."
        name={`Assistant settings: ${assistant.name}`}
        shouldBlock={({ next }) =>
          next.routeId !== "/_authenticated/_frame/_workspace/agents" ||
          next.search.assistantId !== assistant.id ||
          next.search.settings !== "overview"
        }
      />
      <SettingsCard label="Assistant details" footer={(input || pending || error) && footer}>
        <fieldset disabled={pending} className="min-w-0 divide-y">
          {/* The row title is the visible label; each field keeps its own label for screen readers. */}
          <SettingsDetail title="Name">
            <Field data-invalid={nameMissing}>
              <Input
                aria-label="Name"
                id={`${formId}-name`}
                required
                maxLength={agentLimits.nameLength}
                aria-invalid={nameMissing}
                aria-describedby={nameMissing ? `${formId}-name-error` : undefined}
                value={draft.name}
                onChange={(event) => edit("name")(event.target.value)}
              />
              {nameMissing && <FieldError id={`${formId}-name-error`}>Enter a name.</FieldError>}
            </Field>
          </SettingsDetail>
          <SettingsDetail
            title="Account label (optional)"
            description={
              <span id={`${formId}-label-description`}>
                Use a label to tell apart assistants from different accounts.
              </span>
            }
          >
            <Field>
              <Input
                aria-label="Account label (optional)"
                id={`${formId}-label`}
                maxLength={externalAssistantLimits.labelLength}
                aria-describedby={`${formId}-label-description`}
                value={draft.label}
                onChange={(event) => edit("label")(event.target.value)}
              />
            </Field>
          </SettingsDetail>
          <SettingsDetail title="Instructions (optional)">
            {/* The agents' own field; an external agent has no harness, so no built-in rules. */}
            <InstructionsField
              label="Instructions (optional)"
              hideLabel
              name={draft.name}
              agentId={assistant.id}
              rules={false}
              field={{
                state: { value: draft.instructions, meta: { isValid: true, errors: [] } },
                handleBlur: () => {},
                handleChange: edit("instructions"),
                validate: () => {},
              }}
            />
          </SettingsDetail>
        </fieldset>
      </SettingsCard>
    </form>
  );
}
