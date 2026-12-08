import { agentLimits } from "@substrate/contracts/agents";
import {
  externalAssistantLimits,
  type ExternalAssistantConfiguration,
  type UpdateExternalAssistantInput,
} from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { SettingsCard, SettingsDetail, SettingsFooter } from "@/components/layout/settings-section";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type Draft = { name: string; label: string; instructions: string };

const draftOf = (assistant: ExternalAssistantConfiguration): Draft => ({
  name: assistant.name,
  label: assistant.label ?? "",
  instructions: assistant.instructions,
});

/** Only the changed fields. An empty label removes it. */
function changes(draft: Draft, saved: Draft, id: string): UpdateExternalAssistantInput | null {
  const input: UpdateExternalAssistantInput = { id };
  if (draft.name.trim() !== saved.name) input.name = draft.name.trim();
  if (draft.label.trim() !== saved.label) input.label = draft.label.trim() || null;
  if (draft.instructions !== saved.instructions) input.instructions = draft.instructions;
  return Object.keys(input).length > 1 ? input : null;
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
  onSave: (input: UpdateExternalAssistantInput) => void;
  onResetError: () => void;
}) {
  const formId = useId();
  const saved = draftOf(assistant);
  const [draft, setDraft] = useState(saved);
  const input = changes(draft, saved, assistant.id);
  const nameMissing = !draft.name.trim();
  const edit = (field: keyof Draft) => (value: string) => {
    onResetError();
    setDraft((current) => ({ ...current, [field]: value }));
  };
  const footer = (
    <SettingsFooter
      dirty={!!input}
      pending={pending}
      error={error && actionErrorMessage(error, "We couldn't save this assistant. Try again.")}
      form={formId}
      onDiscard={() => {
        setDraft(saved);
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
        if (!pending && input && !nameMissing) onSave(input);
      }}
    >
      <UnsavedChangesGuard
        dirty={!!input}
        description="Your changes to this assistant's name, account label or instructions aren't saved."
        name={`Assistant settings: ${assistant.name}`}
        shouldBlock={({ next }) =>
          next.routeId !== "/_authenticated/_frame/_workspace/agents" ||
          next.search.assistantId !== assistant.id
        }
      />
      <SettingsCard label="Assistant details" footer={(input || pending || error) && footer}>
        <fieldset disabled={pending} className="min-w-0 divide-y">
          {/* The row title is the visible label; each field keeps its own label for screen readers. */}
          <SettingsDetail title="Name">
            <Field data-invalid={nameMissing}>
              <FieldLabel htmlFor={`${formId}-name`} className="sr-only">
                Name
              </FieldLabel>
              <Input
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
            description="Use a label to tell apart assistants from different accounts."
            descriptionId={`${formId}-label-description`}
          >
            <Field>
              <FieldLabel htmlFor={`${formId}-label`} className="sr-only">
                Account label (optional)
              </FieldLabel>
              <Input
                id={`${formId}-label`}
                maxLength={externalAssistantLimits.labelLength}
                aria-describedby={`${formId}-label-description`}
                value={draft.label}
                onChange={(event) => edit("label")(event.target.value)}
              />
            </Field>
          </SettingsDetail>
          <SettingsDetail title="Instructions (optional)">
            <Field>
              <FieldLabel htmlFor={`${formId}-instructions`} className="sr-only">
                Instructions (optional)
              </FieldLabel>
              <Textarea
                id={`${formId}-instructions`}
                // The textarea sizes to its content; these bounds match the agent's instructions.
                className="max-h-128 min-h-32"
                maxLength={agentLimits.instructionsLength}
                value={draft.instructions}
                onChange={(event) => edit("instructions")(event.target.value)}
              />
            </Field>
          </SettingsDetail>
        </fieldset>
      </SettingsCard>
    </form>
  );
}
