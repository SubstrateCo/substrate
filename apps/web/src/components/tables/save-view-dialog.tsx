import { viewFormSchema } from "@substrate/contracts/tables/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";

export function SaveViewDialog({
  name,
  pending,
  error,
  onSave,
  onClose,
}: {
  /** The selected view's name, or empty for a new view. */
  name: string;
  pending: boolean;
  error: Error | null;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const form = useForm({
    defaultValues: { name },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: viewFormSchema },
    onSubmit: ({ value }) => onSave(value.name),
  });
  return (
    <FormDialog
      title="Save view"
      description="Save these filters, sort and visible columns for everyone who can open this table. A view does not change access."
      saveLabel="Save view"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => (
          <FormTextField field={field} id="view-name" label="View name" maxLength={100} />
        )}
      </form.Field>
    </FormDialog>
  );
}
