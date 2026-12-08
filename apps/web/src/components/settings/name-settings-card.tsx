import { revalidateLogic, useForm } from "@tanstack/react-form";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { FormTextField } from "@/components/forms/form-text-field";
import { SettingsDetail, SettingsFooter } from "@/components/layout/settings-section";
import { z } from "zod";

function nameSettingsSchema(missingMessage: string, maxLength: number) {
  return z.object({ name: z.string().trim().min(1, missingMessage).max(maxLength) });
}

export function NameSettingsCard({
  id,
  title,
  description,
  label,
  missingMessage,
  value,
  maxLength = 100,
  readOnlyNote,
  pending,
  error,
  errorDescription,
  onSave,
}: {
  id: string;
  title: string;
  description: string;
  label: string;
  missingMessage: string;
  value: string;
  maxLength?: number;
  readOnlyNote?: string;
  pending: boolean;
  error?: Error | null;
  errorDescription: string;
  onSave: (name: string, onSaved: () => void) => void;
}) {
  const schema = nameSettingsSchema(missingMessage, maxLength);
  // An untouched form follows `value`; reset() returns it to that state.
  const form = useForm({
    defaultValues: { name: value },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmit: ({ value: draft }) => {
      if (pending) return;
      const { name } = schema.parse(draft);
      if (name === value) return;
      onSave(name, () => form.reset());
    },
    onSubmitInvalid: () => document.getElementById(id)?.focus(),
  });
  return (
    <form.Subscribe selector={(state) => state.values.name.trim() !== value}>
      {(dirty) => (
        <>
          <UnsavedChangesGuard
            dirty={dirty}
            description={`Your new ${label.toLowerCase()} isn’t saved.`}
            name={label}
          />
          <SettingsDetail title={title} description={description}>
            <form
              noValidate
              className="max-w-xl min-w-0 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
              }}
            >
              <form.Field name="name">
                {(field) => (
                  <FormTextField
                    field={field}
                    id={id}
                    name={id}
                    label={label}
                    hideLabel
                    maxLength={maxLength}
                    autoComplete="off"
                    aria-required
                    readOnly={Boolean(readOnlyNote)}
                    description={readOnlyNote}
                  />
                )}
              </form.Field>
              {!readOnlyNote && (dirty || pending || error) && (
                <SettingsFooter
                  dirty={dirty}
                  pending={pending}
                  error={error && actionErrorMessage(error, errorDescription)}
                  onDiscard={() => form.reset()}
                />
              )}
            </form>
          </SettingsDetail>
        </>
      )}
    </form.Subscribe>
  );
}
