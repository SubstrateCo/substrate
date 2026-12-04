import type { tableFormSchema } from "@substrate/contracts/tables/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";

/** A form dialog that asks for one name, as when creating a table or saving a view. */
export function NameDialog({
  title,
  description,
  saveLabel,
  field: { id, label, maxLength, autoFocus },
  schema,
  name = "",
  requireName = false,
  pending,
  error,
  onSave,
  onClose,
}: {
  title: string;
  description: string;
  saveLabel: string;
  field: { id: string; label: string; maxLength: number; autoFocus?: boolean };
  schema: typeof tableFormSchema;
  /** The current name, or empty for a new one. */
  name?: string;
  /** Disables saving while the name is blank. */
  requireName?: boolean;
  pending: boolean;
  error: Error | null;
  onSave: (name: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const form = useForm({
    defaultValues: { name },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => onSave(value.name),
  });
  return (
    <form.Subscribe selector={(state) => !state.values.name.trim()}>
      {(blank) => (
        <FormDialog
          title={title}
          description={description}
          saveLabel={saveLabel}
          pending={pending}
          error={error}
          disabled={requireName && blank}
          onClose={onClose}
          onSubmit={() => form.handleSubmit()}
        >
          <form.Field name="name">
            {(field) => (
              <FormTextField
                field={field}
                id={id}
                label={label}
                autoFocus={autoFocus}
                maxLength={maxLength}
              />
            )}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
