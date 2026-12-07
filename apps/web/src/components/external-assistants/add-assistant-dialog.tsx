import {
  externalAssistantLimits,
  type CreateExternalAssistantInput,
  type ExternalProvider,
} from "@substrate/contracts/external-assistants";

import { useId, useState } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { Field, FieldContent, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { externalProviderChoices } from "@/lib/external-assistants/status";
import { z } from "zod";

/** A text field's value; a missing field reads as empty. */
const formText = z.string().trim().catch("");

const firstAvailable = externalProviderChoices.find((choice) => choice.available)?.provider;

/** Adds an assistant. A provider that cannot join with a key yet shows as coming soon. */
export function AddAssistantDialog({
  pending,
  error,
  onCreate,
  onClose,
  onRestoreFocus,
}: {
  pending: boolean;
  error: Error | null;
  onCreate: (input: CreateExternalAssistantInput) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const id = useId();
  const [provider, setProvider] = useState<ExternalProvider | undefined>(firstAvailable);
  return (
    <FormDialog
      title="Add assistant"
      description="Connect an assistant that runs on another service. It acts with your access."
      saveLabel="Add assistant"
      pending={pending}
      disabled={!provider}
      error={error}
      errorDescription="We couldn’t add this assistant. Try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      nativeValidation
      onSubmit={(form) => {
        if (!provider) return;
        const text = (name: string) => formText.parse(form.get(name));
        const label = text("label");
        const instructions = text("instructions");
        onCreate({
          provider,
          name: text("name"),
          ...(label && { label }),
          ...(instructions && { instructions }),
        });
      }}
    >
      <FieldSet>
        <FieldLegend variant="label">Assistant</FieldLegend>
        <RadioGroup
          aria-label="Assistant"
          value={provider ?? ""}
          onValueChange={(next) =>
            setProvider(
              externalProviderChoices.find((choice) => choice.provider === next)?.provider,
            )
          }
        >
          {externalProviderChoices.map((choice) => (
            <FieldLabel key={choice.provider} htmlFor={`${id}-${choice.provider}`}>
              <Field
                orientation="horizontal"
                className="items-center"
                data-disabled={!choice.available || undefined}
              >
                <FieldContent>
                  <span className="font-medium">{choice.label}</span>
                </FieldContent>
                {!choice.available && <Tag className="shrink-0">Coming soon</Tag>}
                <RadioGroupItem
                  id={`${id}-${choice.provider}`}
                  value={choice.provider}
                  disabled={!choice.available}
                />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
      </FieldSet>
      <NativeField
        id={`${id}-name`}
        name="name"
        label="Name"
        required
        missingMessage="Enter a name."
        autoFocus
        maxLength={externalAssistantLimits.nameLength}
        pattern=".*\S.*"
        title="Enter a name."
      />
      <NativeField
        id={`${id}-label`}
        name="label"
        label="Account label (optional)"
        description="Use a label to tell apart assistants from different accounts."
        maxLength={externalAssistantLimits.labelLength}
      />
      <NativeField
        id={`${id}-instructions`}
        name="instructions"
        label="Instructions (optional)"
        multiline
        maxLength={externalAssistantLimits.instructionsLength}
      />
    </FormDialog>
  );
}
