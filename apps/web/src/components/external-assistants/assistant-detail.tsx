import {
  externalAssistantLimits,
  externalProviderInfo,
  type ExternalAssistantConfiguration,
  type UpdateExternalAssistantInput,
} from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import { ExternalAssistantStatusTag, LastSeen } from "./assistant-list";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import {
  SettingsCard,
  SettingsDetail,
  SettingsFooter,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { assistantActor } from "@/lib/external-assistants/status";
import { formatRelativeTime } from "@/lib/format/date";
import { Copy, KeyRound } from "lucide-react";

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

function DetailsForm({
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
      error={error && actionErrorMessage(error, "We couldn’t save this assistant. Try again.")}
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
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && input && !nameMissing) onSave(input);
      }}
    >
      <SettingsCard label="Assistant details" footer={(input || pending || error) && footer}>
        <fieldset disabled={pending} className="min-w-0 divide-y">
          <SettingsDetail title="Name">
            <Field data-invalid={nameMissing}>
              <FieldLabel htmlFor={`${formId}-name`}>Name</FieldLabel>
              <Input
                id={`${formId}-name`}
                required
                maxLength={externalAssistantLimits.nameLength}
                aria-invalid={nameMissing}
                value={draft.name}
                onChange={(event) => edit("name")(event.target.value)}
              />
              {nameMissing && <FieldError>Enter a name.</FieldError>}
            </Field>
          </SettingsDetail>
          <SettingsDetail title="Account label">
            <Field>
              <FieldLabel htmlFor={`${formId}-label`}>Account label (optional)</FieldLabel>
              <Input
                id={`${formId}-label`}
                maxLength={externalAssistantLimits.labelLength}
                aria-describedby={`${formId}-label-description`}
                value={draft.label}
                onChange={(event) => edit("label")(event.target.value)}
              />
              <FieldDescription id={`${formId}-label-description`}>
                Use a label to tell apart assistants from different accounts.
              </FieldDescription>
            </Field>
          </SettingsDetail>
          <SettingsDetail title="Instructions">
            <Field>
              <FieldLabel htmlFor={`${formId}-instructions`}>Instructions (optional)</FieldLabel>
              <Textarea
                id={`${formId}-instructions`}
                maxLength={externalAssistantLimits.instructionsLength}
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

function keyDescription({ keyPrefix, keyCreatedAt }: ExternalAssistantConfiguration["connection"]) {
  if (!keyPrefix)
    return "No key yet. Create one, then paste it into the assistant’s connector form.";
  const created = keyCreatedAt ? `, created ${formatRelativeTime(keyCreatedAt)}` : "";
  return `Key ${keyPrefix}…${created}.`;
}

export function AssistantDetail({
  assistant,
  saving,
  saveError,
  toggleError,
  removing,
  removeError,
  onSave,
  onResetSave,
  onEnabledChange,
  onKey,
  onCopySetupPrompt,
  onDelete,
  onResetDelete,
}: {
  assistant: ExternalAssistantConfiguration;
  saving: boolean;
  /** A failed save of the details form. */
  saveError: Error | null;
  /** A failed change of the on switch. */
  toggleError: Error | null;
  removing: boolean;
  removeError: Error | null;
  onSave: (input: UpdateExternalAssistantInput) => void;
  onResetSave: () => void;
  onEnabledChange: (enabled: boolean) => void;
  /** Opens the key dialog. */
  onKey: () => void;
  /** Present only for providers with a setup prompt. */
  onCopySetupPrompt?: () => void;
  onDelete: (onDone: () => void) => void;
  onResetDelete: () => void;
}) {
  const id = useId();
  const { connection } = assistant;
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <ActorAvatar actor={assistantActor(assistant)} size="md" />
        <span>{externalProviderInfo[assistant.provider].label}</span>
        {assistant.label && <span className="wrap-anywhere">· {assistant.label}</span>}
        <ExternalAssistantStatusTag assistant={assistant} />
        <LastSeen at={connection.lastSeenAt} />
      </div>
      <SettingsSection title="Connection">
        <SettingsCard>
          <div className="min-w-0 divide-y">
            <SettingsToggle
              id={`${id}-enabled`}
              label="On"
              description="When it is off, its key stops working until you turn it on."
              checked={assistant.enabled}
              disabled={saving}
              onCheckedChange={onEnabledChange}
            />
            <SettingsRow
              label="Key"
              description={keyDescription(connection)}
              control={
                <Button type="button" variant="outline" onClick={onKey}>
                  <KeyRound aria-hidden="true" />
                  {connection.keyPrefix ? "Replace key" : "Create key"}
                </Button>
              }
            />
            {onCopySetupPrompt && (
              <SettingsRow
                label="Setup prompt"
                description="Paste it into the assistant. It tells the assistant how to connect and get work. It has no key."
                control={
                  <Button type="button" variant="outline" onClick={onCopySetupPrompt}>
                    <Copy aria-hidden="true" />
                    Copy setup prompt
                  </Button>
                }
              />
            )}
          </div>
          <FormMessage
            error={toggleError}
            errorDescription="We couldn’t save that change. Try again."
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Details">
        <DetailsForm
          key={assistant.id}
          assistant={assistant}
          pending={saving}
          error={saveError}
          onSave={onSave}
          onResetError={onResetSave}
        />
      </SettingsSection>
      <DangerZoneCard
        title="Delete assistant"
        actionLabel={`Delete ${assistant.name}`}
        description="Its key stops working. Messages it wrote stay."
        confirmTitle={`Delete ${assistant.name}?`}
        confirmDescription="Its key stops working at once. Messages it wrote stay. You can’t undo this."
        pending={removing}
        error={removeError}
        errorDescription="We couldn’t delete this assistant. Try again."
        onReset={onResetDelete}
        onConfirm={onDelete}
      />
    </div>
  );
}
